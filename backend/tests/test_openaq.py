import time
from datetime import datetime, timezone

from app import openaq, station_fetcher
from app.store import MemoryStore


def iso(ts):
    return datetime.fromtimestamp(ts, timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


class Resp:
    def __init__(self, data):
        self.data = data

    def raise_for_status(self):
        pass

    def json(self):
        return self.data


class FakeClient:
    """Open-Meteo + OpenAQ in one fake. OpenAQ has: a dead sensor (2018), a fresh far one, a fresh near one."""
    def __init__(self, now, openaq_up=True):
        self.now, self.up, self.calls = now, openaq_up, []

    def _loc(self, i, name, lat, lng, last, sensor):
        return {"id": i, "name": name, "coordinates": {"latitude": lat, "longitude": lng},
                "datetimeLast": {"utc": last}, "sensors": [{"id": sensor, "parameter": {"name": "pm25"}},
                                                          {"id": sensor + 1, "parameter": {"name": "no2"}}]}

    def get(self, url, headers=None, params=None):
        self.calls.append(url)
        if "open-meteo" in url and "air-quality" not in url:
            return Resp({"current": {"visibility": 700, "relative_humidity_2m": 80}})
        if "air-quality" in url:
            return Resp({"current": {"pm2_5": 33.0}})
        assert headers and headers["X-API-Key"] == "k"
        if not self.up:
            raise RuntimeError("openaq down")
        if url.endswith("/locations"):
            return Resp({"results": [
                self._loc(1, "Dead 2018", 13.0300, 77.5900, "2018-02-22T02:45:00Z", 10),
                self._loc(2, "Far fresh", 13.0900, 77.6500, iso(self.now - 600), 20),
                self._loc(3, "Near fresh", 13.0350, 77.5960, iso(self.now - 900), 30)]})
        lid = int(url.split("/")[-2])
        return Resp({"results": [{"sensorsId": {2: 20, 3: 30}[lid] + 1, "value": 5.0, "datetime": {"utc": iso(self.now)}},
                                 {"sensorsId": {2: 20, 3: 30}[lid], "value": {2: 90.0, 3: 71.5}[lid],
                                  "datetime": {"utc": iso(self.now - 900)}}]})


ST = {"station_id": "S6", "name": "Hebbal", "lat": 13.0358, "lng": 77.597}


def test_picks_nearest_fresh_pm25_sensor_not_dead_or_other_parameter():
    now = time.time()
    s = openaq.nearest_pm25(FakeClient(now), "k", ST["lat"], ST["lng"], now)
    assert s["name"] == "Near fresh" and s["value"] == 71.5 and s["km"] < 1 and s["age_s"] <= 900


def test_no_fresh_sensor_returns_none():
    now = time.time()
    assert openaq.nearest_pm25(FakeClient(now), "k", ST["lat"], ST["lng"], now + 10 * 3600) is None


def test_fetcher_uses_openaq_when_key_set_and_records_source(monkeypatch):
    monkeypatch.setenv("OPENAQ_API_KEY", "k")
    store, now = MemoryStore(), time.time()
    assert station_fetcher.run(store, client=FakeClient(now), stations=[ST]) == 1
    o = store.latest_station("S6")
    assert o["pm25"] == 71.5 and o["pm25_src"].startswith("OpenAQ sensor: Near fresh") and o["vis_m"] == 700


def test_fetcher_falls_back_to_model_without_key_or_when_openaq_fails(monkeypatch):
    now = time.time()
    monkeypatch.delenv("OPENAQ_API_KEY", raising=False)
    store = MemoryStore()
    c = FakeClient(now)
    station_fetcher.run(store, client=c, stations=[ST])
    assert store.latest_station("S6")["pm25"] == 33.0 and store.latest_station("S6")["pm25_src"] == "Open-Meteo model"
    assert not any("openaq" in u for u in c.calls)
    monkeypatch.setenv("OPENAQ_API_KEY", "k")
    store2 = MemoryStore()
    station_fetcher.run(store2, client=FakeClient(now, openaq_up=False), stations=[ST])
    assert store2.latest_station("S6")["pm25"] == 33.0


def test_env_file_loader_does_not_override_real_env(tmp_path, monkeypatch):
    from app import envfile
    f = tmp_path / "backend" / "app"
    f.mkdir(parents=True)
    (tmp_path / "backend" / ".env").write_text("# c\nOQ_A=from_file\nOQ_B = 'quoted'\nOQ_EMPTY=\n", encoding="utf-8")
    monkeypatch.setattr(envfile, "__file__", str(f / "envfile.py"))
    monkeypatch.setenv("OQ_A", "real_env")
    monkeypatch.delenv("OQ_B", raising=False)
    monkeypatch.delenv("OQ_EMPTY", raising=False)
    envfile.load_env()
    import os
    assert os.environ["OQ_A"] == "real_env" and os.environ["OQ_B"] == "quoted" and "OQ_EMPTY" not in os.environ
    monkeypatch.delenv("OQ_B", raising=False)
