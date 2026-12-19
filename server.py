"""Cyber insurer agent: API, insurer dashboard (/) and customer portal (/portal).
Run: python -m uvicorn server:app --port 8000 --reload
"""
import os
import threading
import time
from pathlib import Path
from typing import List

from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.responses import FileResponse, RedirectResponse
from urllib.parse import quote
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

def _load_env(path):
    """Read KEY=value lines from .env (no extra package). Values already set in the shell win."""
    if not path.exists():
        return
    for line in path.read_text(encoding="utf-8", errors="ignore").splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        k, v = line.split("=", 1)
        v = v.split(" #")[0].strip().strip('"').strip("'")
        if k.strip() and v and k.strip() not in os.environ:
            os.environ[k.strip()] = v


_load_env(Path(__file__).resolve().parent / ".env")

from agent import engine, extract, feeds, pipeline, slack  # noqa: E402

app = FastAPI(title="Cyber insurer agent")
ROOT = Path(__file__).resolve().parent
BASE_URL = os.environ.get("BASE_URL", "http://localhost:8000")
# One customer is held back so it can upload its SOC 2 live through the customer portal.
HOLDOUT = os.environ.get("DEMO_HOLDOUT", "C14")
UPLOADS = ROOT / "uploads"

STATE = {"customers": {}, "result": None, "alerts": [], "warnings": [], "events": [], "news_queue": [], "outreach": {},
         "autoplay": int(os.environ.get("DEMO_AUTOPLAY", "8")), "base_url": BASE_URL, "kev_status": "not checked yet"}


def log(msg):
    STATE["events"].insert(0, {"t": time.strftime("%H:%M:%S"), "msg": msg})


STATE.update(log=log, on_change=lambda: None)


def seed():
    p = extract.load_portfolio()
    STATE["customers"] = {k: v for k, v in p["customers"].items() if k != HOLDOUT}
    STATE.update(result=None, alerts=[], warnings=[], mode=p["mode"], outreach={}, peer_queued=False)
    STATE["news_queue"].clear()
    pipeline.RUNS.clear()
    STATE["events"].clear()
    log(f"Book loaded: {len(STATE['customers'])} customers ({p['mode']} mode). Watching vendor news and the CISA list.")


seed()
threading.Thread(target=pipeline.watcher, args=(STATE,), daemon=True).start()
app.mount("/static", StaticFiles(directory=ROOT / "static"), name="static")


@app.get("/")
def index():
    return FileResponse(ROOT / "static" / "index.html")


@app.get("/portal")
def portal_page():
    return FileResponse(ROOT / "static" / "portal.html")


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
            "customers": sorted(cust.values(), key=lambda c: int(c["id"][1:])),
            "vendors": [{"vendor": v, "customers": ids,
                         "duties": len(engine.VENDORS.get(engine.resolve_vendor(v) or "", {}).get("customer_duties", []))}
                        for v, ids in shared],
            "gaps": engine.gaps(cust), "trends": engine.trends(cust),
            "holdout": next((p.name for p in extract.REPORTS.glob(f"{HOLDOUT}-*.md")), None), "holdout_id": HOLDOUT}


@app.post("/api/intake")
async def intake(files: List[UploadFile] = File(...), company: str = Form("")):
    data = [(f.filename, await f.read()) for f in files]
    if not data:
        raise HTTPException(400, "No files")
    run = pipeline.start_intake(STATE, data, company)
    log(f"Intake started: {company or data[0][0]} ({len(data)} files).")
    return {"run": run["id"]}


# ---------- customer portal ----------

@app.get("/api/portal/{cid}")
def portal(cid: str):
    c = STATE["customers"].get(cid)
    name = c["name"] if c else next(
        (p.stem.split("-", 1)[1].replace("-", " ").title() for p in extract.REPORTS.glob(f"{cid}-*.md")), cid)
    runs = [r for r in pipeline.list_runs() if r["kind"] == "intake" and r.get("portal") == cid]
    alerts = [a for a in STATE["alerts"] if a["cid"] == cid and a["status"] == "sent"]
    row = next((r for r in (STATE["result"] or {}).get("rows", []) if r["cid"] == cid), None)
    warns = [{**w, "is_done": cid in w["done"], "matched": None, "done": None} for w in STATE["warnings"] if cid in w["matched"]]
    return {"cid": cid, "name": name, "in_book": bool(c), "warnings": warns, "sample": next((p.name for p in extract.REPORTS.glob(f"{cid}-*.md")), None),
            "run": ({k: v for k, v in runs[0].items() if k != "t0"} if runs else None), "alerts": alerts, "row": row}


@app.get("/api/portal-list")
def portal_list():
    ids = [HOLDOUT] + [c for c in sorted(STATE["customers"], key=lambda x: int(x[1:])) if int(c[1:]) <= 25 and c != HOLDOUT]
    names = {c: STATE["customers"][c]["name"] if c in STATE["customers"] else portal(c)["name"] for c in ids}
    return [{"cid": c, "name": names[c]} for c in ids]


@app.post("/api/portal/new")
def portal_new():
    nxt = max([int(c[1:]) for c in STATE["customers"]] + [len(STATE["customers"])]) + 1
    STATE.setdefault("reserved", set())
    while f"C{nxt:03d}" in STATE["reserved"]:
        nxt += 1
    cid = f"C{nxt:03d}"
    STATE["reserved"].add(cid)
    return {"cid": cid}


@app.post("/api/portal/{cid}/upload")
async def portal_upload(cid: str, files: List[UploadFile] = File(...), company: str = Form("")):
    data = [(f.filename, await f.read()) for f in files]
    if not data:
        raise HTTPException(400, "No files")
    if not data[0][0].upper().startswith(cid):
        data[0] = (f"{cid}-{data[0][0]}", data[0][1])
    run = pipeline.start_intake(STATE, data, company)
    run["portal"] = cid
    log(f"Customer portal: {company or cid} uploaded {len(data)} file(s).")
    return {"run": run["id"]}


@app.post("/api/portal/{cid}/sample")
def portal_sample(cid: str):
    f = next(extract.REPORTS.glob(f"{cid}-*.md"), None)
    if not f:
        raise HTTPException(404)
    run = pipeline.start_intake(STATE, [(f.name, f.read_bytes())], "", rules=True)
    run["portal"] = cid
    log(f"Customer portal: {cid} uploaded its SOC 2.")
    return {"run": run["id"]}


@app.post("/api/portal/{cid}/warning/{wid}/done")
def warning_done(cid: str, wid: str):
    w = next((x for x in STATE["warnings"] if x["id"] == wid), None)
    if not w or cid not in w["matched"]:
        raise HTTPException(404)
    if cid not in w["done"]:
        w["done"].append(cid)
        log(f"{STATE['customers'].get(cid, {}).get('name', cid)} marked the shared warning done.")
    return {"ok": True}


@app.post("/api/portal/{cid}/reset")
def portal_reset(cid: str):
    """Clear one company so the same company can upload again: its file, runs, alerts, reply and warning ticks."""
    with pipeline.LOCK:
        for rid in [r["id"] for r in pipeline.RUNS.values() if r.get("portal") == cid]:
            pipeline.RUNS.pop(rid, None)
        STATE["alerts"] = [a for a in STATE["alerts"] if a["cid"] != cid]
        if cid == HOLDOUT:  # the demo company: let the shared warning play again after its next Fixed
            STATE["warnings"], STATE["peer_queued"] = [], False
        for w in STATE["warnings"]:
            for k in ("done", "matched"):
                if cid in w[k]:
                    w[k].remove(cid)
        seeded = cid != HOLDOUT and not cid in STATE.get("reserved", set())
        res = STATE["result"]
        if not seeded:
            STATE["customers"].pop(cid, None)
            if res:
                res["rows"] = [r for r in res["rows"] if r["cid"] != cid]
                res["exposed"] = len(res["rows"])
                res["urgent"] = sum(r["band"] == "Urgent" for r in res["rows"])
        elif res:
            for r in res["rows"]:
                if r["cid"] == cid and r.get("ack"):
                    r["band"] = r.pop("band_before", r["band"]) if r.get("band_before") else r["band"]
                    r.pop("ack", None)
    log(f"Customer portal: {cid} reset so it can upload again.")
    return {"ok": True}


@app.post("/api/peer/replay")
def peer_replay():
    STATE["news_queue"].append({"at": time.time(), "kind": "peer", "title": "peer report", "text": "", "source": "peer"})
    return {"queued": True}


@app.post("/api/ack")
async def ack(cid: str = Form(...), status: str = Form(...), note: str = Form(""), proof: UploadFile = File(None)):
    res = STATE["result"]
    if not res:
        raise HTTPException(400, "No active incident")
    pname = None
    if proof is not None and proof.filename:
        UPLOADS.mkdir(exist_ok=True)
        pname = Path(proof.filename).name
        (UPLOADS / f"{cid}-proof-{pname}").write_bytes(await proof.read())
    return _ack(cid, status, note, pname)


def _ack(cid, status, note="", pname=None):
    res = STATE["result"]
    if not res:
        raise HTTPException(400, "No active incident")
    for r in res["rows"]:
        if r["cid"] == cid:
            r["ack"] = {"status": status, "note": note, "proof": pname, "t": time.strftime("%H:%M")}
            if status in ("fixed", "not affected"):
                r["band_before"], r["band"] = r.get("band_before") or r["band"], "Resolved"
            for a in STATE["alerts"]:
                if a["cid"] == cid:
                    a["reply"] = r["ack"]
            log(f"{r['name']} replied: {status}" + (f", proof attached ({pname})" if pname else "") + ".")
            if status == "fixed" and STATE["autoplay"] and not STATE.get("peer_queued"):
                STATE["peer_queued"] = True
                STATE["news_queue"].append({"at": time.time() + 4, "kind": "peer", "title": "peer report", "text": "", "source": "peer"})
            slack.send(slack.customer_reply(r, BASE_URL))
            return r
    raise HTTPException(404, "Customer not in this incident")


# ---------- Slack buttons: do the action, then open the right page ----------

@app.get("/act/ack")
def act_ack(cid: str, status: str):
    if status not in ("not affected", "need help"):
        raise HTTPException(400)
    try:
        _ack(cid, status, "Sent from the Slack button")
        msg = f"Sent to your insurer: {status}"
    except HTTPException:
        msg = "This alert is no longer open"
    return RedirectResponse(f"/portal?c={cid}&msg={quote(msg)}", 303)


@app.get("/act/approve-all")
def act_approve_all():
    n = alerts_approve_all()["approved"]
    return RedirectResponse(f"/#exposed?msg={quote(f'Approved and sent {n} alerts')}", 303)


@app.get("/act/call")
def act_call(cid: str):
    a = next((x for x in STATE["alerts"] if x["cid"] == cid), None)
    if a:
        alert_call(a["id"])
    return RedirectResponse(f"/#exposed?c={cid}&msg={quote('Call booked')}", 303)


# ---------- detection ----------

class Notice(BaseModel):
    text: str
    source: str = "Typed by the underwriter"


@app.post("/api/signal")
def signal(n: Notice):
    run = pipeline.start_incident(STATE, n.text, n.source)
    return {"run": run["id"]}


@app.post("/api/news/replay")
def replay():
    title, text = engine.NOTICES["drift"]
    STATE["news_queue"].append({"at": time.time(), "title": title, "text": text, "source": "Vendor news feed (replay)"})
    return {"queued": True}


@app.get("/api/runs")
def runs():
    return [{k: v for k, v in r.items() if k != "t0"} for r in pipeline.list_runs()]


# ---------- underwriter ----------

def _alert(aid):
    a = next((x for x in STATE["alerts"] if x["id"] == aid), None)
    if not a:
        raise HTTPException(404, "No such alert")
    return a


@app.post("/api/alerts/approve-all")
def alerts_approve_all():
    wait = [a for a in STATE["alerts"] if a["status"] == "waiting for underwriter"]
    for a in wait:
        alert_approve(a["id"], notify=False)
    if wait:
        slack.send(slack.batch_approved(wait, BASE_URL))
    return {"approved": len(wait)}


@app.post("/api/alerts/{aid}/approve")
def alert_approve(aid: str, notify: bool = True):
    a = _alert(aid)
    a.update(status="sent", to="CISO, CEO, CTO", approved_by="underwriter", t=time.strftime("%H:%M"))
    if notify:
        a["delivery"] = slack.send(slack.customer_alert(a, BASE_URL))
    log(f"Underwriter approved the alert for {a['name']}. Sent on Slack to CISO, CEO, CTO.")
    return a


@app.post("/api/alerts/{aid}/call")
def alert_call(aid: str):
    a = _alert(aid)
    a["call"] = "Call booked " + time.strftime("%H:%M")
    log(f"Call booked with {a['name']}.")
    return a


class Correction(BaseModel):
    note: str


@app.post("/api/alerts/{aid}/correction")
def alert_correction(aid: str, c: Correction):
    a = _alert(aid)
    a["correction"] = c.note
    log(f"Correction sent to {a['name']}: {c.note}")
    return a


@app.get("/api/state")
def state():
    q = STATE["news_queue"]
    return {"result": STATE["result"], "alerts": STATE["alerts"], "events": STATE["events"][:60],
            "kev_status": STATE["kev_status"], "news_due": max(0, round(min(n["at"] for n in q) - time.time())) if q else None,
            "outreach": STATE["outreach"], "slack": bool(os.environ.get("SLACK_WEBHOOK_URL")),
            "book_size": len(STATE["customers"]),
            "warnings": [{**w, "matched": len(w["matched"]), "done": len(w["done"])} for w in STATE["warnings"]]}


# ---------- outside the book ----------

@app.get("/api/outside")
def outside(vendor: str):
    v = engine.resolve_vendor(vendor) or vendor
    return engine.outside_book(v)


@app.get("/api/outreach")
def outreach(company: str, vendor: str):
    return {"draft": engine.outreach_draft(company, vendor), "status": STATE["outreach"].get(company, "draft, needs approval")}


class Lead(BaseModel):
    company: str
    domain: str = ""
    posts: int = 0


@app.post("/api/outreach/approve")
def outreach_approve(c: Lead):
    """A person approves the lead; it goes to the insurer's CRM (HubSpot if HUBSPOT_TOKEN is set)."""
    tok = os.environ.get("HUBSPOT_TOKEN")
    v = (STATE["result"] or {}).get("vendor", "Salesloft (incl. Drift)").split(" (")[0]
    status = "Approved · CRM not connected (preview)"
    if tok:
        import requests
        try:
            r = requests.post("https://api.hubapi.com/crm/v3/objects/companies", timeout=15,
                              headers={"Authorization": f"Bearer {tok}"},
                              json={"properties": {"name": c.company, "domain": c.domain,
                                                   "description": f"Lead from cyber insurer agent: {c.posts} job posts name {v}. Offer: free exposure check."}})
            status = "Sent to HubSpot" if r.ok else f"HubSpot error {r.status_code}"
        except Exception as e:
            status = f"HubSpot unreachable ({type(e).__name__})"
    STATE["outreach"][c.company] = status
    log(f"Lead approved by a person: {c.company}. {status}.")
    return {"status": status}


@app.get("/api/vuln/{cve}")
def vuln(cve: str):
    return feeds.vuln(cve)
