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


def seed(event, context):            # one-off: load junctions + officers from core/sim
    from app.store import _seed
    from app.dynamo_store import to_ddb
    s = _store()
    for j in _seed("junctions.json"):
        s.t_junctions.put_item(Item=to_ddb(j))
    for o in _seed("officers.json"):
        s.t_officers.put_item(Item=to_ddb(o))
    return {"ok": True}
