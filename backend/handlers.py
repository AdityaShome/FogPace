"""Lambda entry points. All handlers lazy-load only what they need on cold start."""
store = None
_api = None


def _store():
    global store
    if store is None:
        from app.store import make_store
        store = make_store()
    return store


def api(event, context):
    global _api
    if _api is None:
        from mangum import Mangum
        from app.main import app
        _api = Mangum(app)
    return _api(event, context)


def fusion(event, context):          # EventBridge, every 5 min
    from app import service
    s = _store()
    service.run_fusion(s)
    return {"junctions": len(s.list_junctions())}


def stations(event, context):        # EventBridge, every 15 min
    from app import station_fetcher
    return {"written": station_fetcher.run(_store())}


def _cfn_respond(event, context, status, data=None, reason=""):
    """Send CloudFormation CustomResource response via stdlib urllib (no cfnresponse pkg needed)."""
    import json
    import urllib.request
    body = json.dumps({
        "Status": status,
        "Reason": reason or f"See CloudWatch Log Stream: {getattr(context, 'log_stream_name', '')}",
        "PhysicalResourceId": getattr(context, "log_stream_name", "fogpace-seed"),
        "StackId": event["StackId"],
        "RequestId": event["RequestId"],
        "LogicalResourceId": event["LogicalResourceId"],
        "Data": data or {},
    }).encode("utf-8")
    req = urllib.request.Request(event["ResponseURL"], data=body, method="PUT", headers={"Content-Type": ""})
    with urllib.request.urlopen(req, timeout=5):
        pass


def seed(event, context):            # CloudFormation CustomResource OR manual invoke
    from app.store import _seed
    from app.dynamo_store import to_ddb
    is_cfn = isinstance(event, dict) and "ResponseURL" in event
    try:
        if is_cfn and event.get("RequestType") == "Delete":
            _cfn_respond(event, context, "SUCCESS")
            return {"ok": True}
        s = _store()
        for j in _seed("junctions.json"):
            s.t_junctions.put_item(Item=to_ddb(j))
        for o in _seed("officers.json"):
            s.t_officers.put_item(Item=to_ddb(o))
        if is_cfn:
            try:
                from app import service, station_fetcher
                station_fetcher.run(s)
                service.run_fusion(s)
            except Exception:
                pass   # initial station fetch is best-effort during deploy
            _cfn_respond(event, context, "SUCCESS", {"Seeded": True})
        return {"ok": True}
    except Exception as e:
        if is_cfn:
            _cfn_respond(event, context, "FAILED", reason=str(e))
        raise
