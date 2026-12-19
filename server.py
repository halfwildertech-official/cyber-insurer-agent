"""Cyber insurer agent: API + dashboard. Run: uvicorn server:app --reload --port 8000"""
import os
import time
from pathlib import Path

from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse
from pydantic import BaseModel

from agent import engine, extract, feeds, slack

app = FastAPI(title="Cyber insurer agent")
ROOT = Path(__file__).resolve().parent
BASE_URL = os.environ.get("BASE_URL", "http://localhost:8000")

STATE = {"portfolio": None, "accuracy": None, "result": None, "alert": None, "log": []}


def log(msg):
    STATE["log"].insert(0, {"t": time.strftime("%H:%M:%S"), "msg": msg})


def portfolio():
    if STATE["portfolio"] is None:
        p = extract.load_portfolio()
        STATE["portfolio"] = p
        STATE["accuracy"] = extract.accuracy(p["customers"])
        log(f"Read {len(p['customers'])} customer files ({p['mode']} mode). Accuracy vs answer key: "
            f"vendors {STATE['accuracy']['vendors_found']}, control results {STATE['accuracy']['control_results_correct']}")
    return STATE["portfolio"]


@app.get("/")
def index():
    return FileResponse(ROOT / "static" / "index.html")


@app.post("/api/load")
def load(reset: bool = True):
    if reset:
        STATE.update(portfolio=None, result=None, alert=None)
    p = portfolio()
    cust = p["customers"]
    vmap = engine.vendor_map(cust)
    return {"mode": p["mode"], "accuracy": STATE["accuracy"], "customers": list(cust.values()),
            "vendor_map": {v: sorted({h["cid"] for h in hs}) for v, hs in vmap.items()},
            "gaps": engine.gaps(cust), "trends": engine.trends(cust)}


class Trigger(BaseModel):
    vendor: str
    source: str = "manual"


@app.post("/api/trigger")
def trigger(t: Trigger):
    cust = portfolio()["customers"]
    v = engine.resolve_vendor(t.vendor)
    if not v:
        log(f"Trigger '{t.vendor}': no customer file or duty list names this vendor. No alert (no false alarm).")
        return {"vendor": t.vendor, "known": False, "message":
                "No vendor named in any customer file and no duty list on record. Watching for updates; no alert sent."}
    res = engine.run_trigger(cust, v, llm=extract.use_llm())
    STATE["result"], STATE["alert"] = res, {"status": "pending approval", "payload": slack.build_alert(res, BASE_URL)}
    log(f"Trigger '{v}' ({t.source}): {res['exposed']} exposed, {res['urgent']} urgent. Slack alert waiting for underwriter approval.")
    return {"known": True, **res}


@app.post("/api/approve")
def approve():
    if not STATE["alert"]:
        raise HTTPException(400, "No alert pending")
    out = slack.send(STATE["alert"]["payload"])
    STATE["alert"]["status"] = "sent" if out.get("sent") else "approved (preview)"
    STATE["alert"]["delivery"] = out
    log(f"Underwriter approved. Slack: {out}")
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
                r["band_before"], r["band"] = r["band"], "Resolved"
            log(f"{r['name']} replied: {a.status}. {a.note}")
            return r
    raise HTTPException(404, "Customer not in this incident")


@app.get("/api/state")
def state():
    return {"result": STATE["result"], "alert": STATE["alert"], "log": STATE["log"][:30], "accuracy": STATE["accuracy"]}


@app.get("/api/outside")
def outside(vendor: str):
    v = engine.resolve_vendor(vendor) or vendor
    return engine.outside_book(v)


@app.get("/api/outreach")
def outreach(company: str, vendor: str):
    return {"draft": engine.outreach_draft(company, vendor), "status": "needs approval before sending"}


@app.get("/api/kev")
def kev(vendor: str):
    term = "moveit" if "moveit" in vendor.lower() else vendor.split(" (")[0].split()[0]
    return {"vendor": vendor, "kev": feeds.kev_for_vendor(term)}


@app.get("/api/vuln/{cve}")
def vuln(cve: str):
    return feeds.vuln(cve)


@app.get("/api/ransomware")
def ransomware(q: str):
    return {"q": q, "hits": feeds.ransomware_recent(q)}
