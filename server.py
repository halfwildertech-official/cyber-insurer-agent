"""Cyber insurer agent: API + dashboard. Run: python -m uvicorn server:app --port 8000"""
import os
import time
from pathlib import Path
from typing import List

from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

from agent import engine, extract, feeds, pipeline, slack

app = FastAPI(title="Cyber insurer agent")
ROOT = Path(__file__).resolve().parent
BASE_URL = os.environ.get("BASE_URL", "http://localhost:8000")
# One customer is held back so it can be submitted live through intake during the demo.
HOLDOUT = os.environ.get("DEMO_HOLDOUT", "C21")

STATE = {"customers": {}, "result": None, "alert": None, "events": []}


def log(msg):
    STATE["events"].insert(0, {"t": time.strftime("%H:%M:%S"), "msg": msg})


def on_change():
    """Rebuild the alert whenever the incident changes (new customer, reply)."""
    res = STATE["result"]
    if not res:
        return
    prev = STATE["alert"]
    STATE["alert"] = {"status": "pending approval", "payload": slack.build_alert(res, BASE_URL),
                      "updated": bool(prev), "t": time.strftime("%H:%M")}


STATE.update(log=log, on_change=on_change)


def seed():
    p = extract.load_portfolio()
    STATE["customers"] = {k: v for k, v in p["customers"].items() if k != HOLDOUT}
    STATE.update(result=None, alert=None, mode=p["mode"])
    pipeline.RUNS.clear()
    STATE["events"].clear()
    log(f"Book loaded: {len(STATE['customers'])} customers ({p['mode']} mode). {HOLDOUT} held back for live intake.")


seed()
app.mount("/static", StaticFiles(directory=ROOT / "static"), name="static")


@app.get("/")
def index():
    return FileResponse(ROOT / "static" / "index.html")


@app.get("/samples/{name}")
def sample(name: str):
    f = (extract.REPORTS / name).resolve()
    if f.parent != extract.REPORTS.resolve() or not f.exists():
        raise HTTPException(404)
    return FileResponse(f, filename=name)


@app.post("/api/reset")
def reset():
    seed()
    return {"ok": True}


@app.get("/api/book")
def book():
    cust = STATE["customers"]
    vmap = engine.vendor_map(cust)
    shared = sorted(((v, sorted({h["cid"] for h in hs})) for v, hs in vmap.items()), key=lambda x: -len(x[1]))
    return {"mode": "Claude" if extract.use_llm() else "Rules", "accuracy": extract.accuracy(cust),
            "customers": sorted(cust.values(), key=lambda c: c["id"]),
            "vendors": [{"vendor": v, "customers": ids, "duties": len(engine.VENDORS.get(engine.resolve_vendor(v) or "", {}).get("customer_duties", []))}
                        for v, ids in shared],
            "gaps": engine.gaps(cust), "trends": engine.trends(cust),
            "holdout": next((p.name for p in extract.REPORTS.glob(f"{HOLDOUT}-*.md")), None)}


@app.post("/api/intake")
async def intake(files: List[UploadFile] = File(...), company: str = Form("")):
    data = [(f.filename, await f.read()) for f in files]
    if not data:
        raise HTTPException(400, "No files")
    run = pipeline.start_intake(STATE, data, company)
    log(f"Intake started: {company or data[0][0]} ({len(data)} files).")
    return {"run": run["id"]}


@app.post("/api/intake/sample")
def intake_sample():
    f = next(extract.REPORTS.glob(f"{HOLDOUT}-*.md"))
    run = pipeline.start_intake(STATE, [(f.name, f.read_bytes())], "")
    log(f"Intake started: sample pack {f.name}.")
    return {"run": run["id"]}


class Signal(BaseModel):
    vendor: str
    source: str = "Manual signal"


@app.post("/api/signal")
def signal(s: Signal):
    run = pipeline.start_incident(STATE, s.vendor, s.source)
    return {"run": run["id"]}


@app.get("/api/runs")
def runs():
    return [{k: v for k, v in r.items() if k != "t0"} for r in pipeline.list_runs()]


@app.post("/api/approve")
def approve():
    if not STATE["alert"]:
        raise HTTPException(400, "No alert pending")
    out = slack.send(STATE["alert"]["payload"])
    STATE["alert"]["status"] = "sent" if out.get("sent") else "approved (preview)"
    STATE["alert"]["delivery"] = out
    log("Underwriter approved the alert. " + ("Sent to Slack." if out.get("sent") else "Slack not configured, shown as preview."))
    return STATE["alert"]


class Ack(BaseModel):
    cid: str
    status: str  # fixed | not affected | need help
    note: str = ""


@app.post("/api/ack")
def ack(a: Ack):
    res = STATE["result"]
    if not res:
        raise HTTPException(400, "No active incident")
    for r in res["rows"]:
        if r["cid"] == a.cid:
            r["ack"] = {"status": a.status, "note": a.note, "t": time.strftime("%H:%M")}
            if a.status in ("fixed", "not affected"):
                r["band_before"], r["band"] = r.get("band_before") or r["band"], "Resolved"
            log(f"{r['name']} replied: {a.status}.")
            return r
    raise HTTPException(404, "Customer not in this incident")


@app.get("/api/state")
def state():
    return {"result": STATE["result"], "alert": STATE["alert"], "events": STATE["events"][:50]}


@app.get("/api/outside")
def outside(vendor: str):
    v = engine.resolve_vendor(vendor) or vendor
    return engine.outside_book(v)


@app.get("/api/outreach")
def outreach(company: str, vendor: str):
    return {"draft": engine.outreach_draft(company, vendor), "status": "needs approval before sending"}


@app.get("/api/vuln/{cve}")
def vuln(cve: str):
    return feeds.vuln(cve)
