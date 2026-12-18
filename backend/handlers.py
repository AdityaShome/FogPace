"""Lambda entry points. All three share the code in app/ and the core layer."""
from mangum import Mangum

from app import service, station_fetcher
from app.main import app, store

api = Mangum(app)


def fusion(event, context):          # EventBridge, every 5 min
    service.run_fusion(store)
    return {"junctions": len(store.list_junctions())}


def stations(event, context):        # EventBridge, every 15 min
    return {"written": station_fetcher.run(store)}


def seed(event, context):            # one-off: load junctions + officers from core/sim
    from app.store import _seed
    from app.dynamo_store import to_ddb
    for j in _seed("junctions.json"):
        store.t_junctions.put_item(Item=to_ddb(j))
    for o in _seed("officers.json"):
        store.t_officers.put_item(Item=to_ddb(o))
    return {"ok": True}
