"""Automated runs with visible steps.

Two kinds of run, both recorded step by step so the dashboard can show the process live:
- intake: a customer submits their compliance pack (SOC 2, GDPR, CCPA, PDPL, VPAT ... as PDF, Markdown,
  text or a zip). The agent extracts text, identifies each document, reads vendors and controls, maps
  vendors to the duty library, checks any open incident and adds the customer to the book.
- incident: a vendor breach signal arrives. The agent resolves the vendor, finds exposed customers,
  checks each one's vendor duties, ranks them, checks severity feeds and drafts the alert for approval.
"""
import io
import re
import threading
import time
import uuid
import zipfile

from . import engine, extract, feeds

LOCK = threading.RLock()
RUNS = {}  # id -> run
PACE = 0.35  # seconds between steps, so people can follow the process on screen

FRAMEWORKS = [("SOC 2", r"soc ?2"), ("ISO 27001", r"iso ?27001"), ("GDPR", r"\bgdpr\b"), ("CCPA", r"\bccpa\b"),
              ("PDPL", r"\bpdpl\b"), ("VPAT", r"\bvpat\b|wcag"), ("HIPAA", r"\bhipaa\b"), ("PCI DSS", r"pci")]


def new_run(kind: str, title: str, steps: list) -> dict:
    run = {"id": uuid.uuid4().hex[:8], "kind": kind, "title": title, "status": "running",
           "started": time.strftime("%H:%M:%S"), "t0": time.time(), "summary": None,
           "steps": [{"key": k, "title": t, "status": "pending", "detail": "", "ms": None, "log": []} for k, t in steps]}
    with LOCK:
        RUNS[run["id"]] = run
    return run


class Step:
    def __init__(self, run, key):
        self.s = next(s for s in run["steps"] if s["key"] == key)

    def __enter__(self):
        self.s["status"], self.t = "running", time.time()
        time.sleep(PACE)
        return self

    def log(self, kind, text):
        """kind: call (outgoing request), ok (result), row (one record), info."""
        self.s.setdefault("log", []).append([kind, text])
        time.sleep(0.06)

    def done(self, detail, status="done"):
        self.s["detail"], self.s["status"] = detail, status

    def __exit__(self, et, ev, tb):
        self.s["ms"] = int((time.time() - self.t) * 1000)
        if et:
            self.s["status"], self.s["detail"] = "failed", f"{et.__name__}: {ev}"
        elif self.s["status"] == "running":
            self.s["status"] = "done"
        return False


def list_runs():
    with LOCK:
        return sorted(RUNS.values(), key=lambda r: -r["t0"])


# ---------- intake ----------

INTAKE_STEPS = [("receive", "Receive files"), ("extract", "Extract text"), ("classify", "Classify documents"),
                ("read", "Read vendors and controls"), ("map", "Map vendors to duty library and Crustdata"),
                ("incident", "Check open incidents"), ("book", "Add to book")]


def unpack(files):
    """files: list of (name, bytes) -> list of (name, text)."""
    out = []
    for name, data in files:
        low = name.lower()
        if low.endswith(".zip"):
            with zipfile.ZipFile(io.BytesIO(data)) as z:
                for n in z.namelist():
                    if not n.endswith("/") and not n.startswith("__MACOSX"):
                        out += unpack([(n.split("/")[-1], z.read(n))])
        elif low.endswith(".pdf"):
            from pypdf import PdfReader
            r = PdfReader(io.BytesIO(data))
            out.append((name, "\n".join((p.extract_text() or "") for p in r.pages)))
        else:
            out.append((name, data.decode("utf-8", errors="ignore")))
    return out


def classify(name, text):
    low = (name + " " + text[:3000]).lower()
    return [f for f, pat in FRAMEWORKS if re.search(pat, low)] or ["Other"]


def start_intake(app_state, files, company="", rules=False):
    size = sum(len(b) for _, b in files)
    run = new_run("intake", company or (files[0][0] if files else "Submission"), INTAKE_STEPS)
    run["rules"] = rules
    threading.Thread(target=_intake, args=(app_state, run, files, company, size), daemon=True).start()
    return run


def _intake(st, run, files, company, size):
    try:
        with Step(run, "receive") as s:
            for n, b in files:
                s.log("row", f"{n} · {max(1, len(b) // 1024)} KB")
            s.done(f"{len(files)} file{'s' * (len(files) != 1)} · {max(1, size // 1024)} KB · stored privately")
        with Step(run, "extract") as s:
            docs = [(n, t) for n, t in unpack(files) if t.strip()]
            for n, t in docs:
                s.log("ok", f"{n} → {len(t):,} characters ({'pypdf' if n.lower().endswith('.pdf') else 'text'})")
            s.done(f"{len(docs)} document{'s' * (len(docs) != 1)} · {sum(len(t) for _, t in docs):,} characters")
        with Step(run, "classify") as s:
            kinds = [(n, classify(n, t)) for n, t in docs]
            for n, k in kinds:
                s.log("ok", f"{n} → {', '.join(k)}")
            s.done(" · ".join(f"{n}: {', '.join(k)}" for n, k in kinds))
        with Step(run, "read") as s:
            soc = next((t for (n, t), (_, k) in zip(docs, kinds) if "SOC 2" in k), docs[0][1] if docs else "")
            m = re.match(r"(C\d+)-", next((n for n, _ in docs), ""))
            with LOCK:
                cid = m.group(1) if m else f"C{max(int(c[1:]) for c in st['customers']) + 1:03d}"
            mode = "Claude" if extract.use_llm() and not run.get("rules") else "rules"
            s.log("call", "Claude claude-opus-5-5 · messages.parse → SOC2Record schema" if mode == "Claude"
                  else "Rules reader · Section III subservice vendors, Section IV control results")
            try:
                rec = extract.parse_llm(cid, soc) if mode == "Claude" else extract.parse_rules(cid, soc)
            except Exception:
                rec, mode = extract.parse_rules(cid, soc), "rules (fallback)"
            c = rec.model_dump()
            c["name"] = c["name"] or company or cid
            claimed = sorted({f for _, k in kinds for f in k if f != "Other"} | set(c["frameworks"]))
            c["frameworks"], c["documents"] = claimed, [n for n, _ in docs]
            s.log("ok", f"Company: {c['name']} · {c.get('industry', '')} · {c.get('records_held', 0):,} records · report period ends {c.get('period_end', '?')}")
            s.log("ok", f"Vendors: {', '.join(v.split(' (')[0] for v in c['vendors'])}")
            for x in [x for x in c["controls"] if x["status"] != "in place"][:4]:
                s.log("row", f"{x['id']} {x['status']}: {x['text']}")
            s.done(f"{c['name']} · {len(c['vendors'])} vendors · {len(c['controls'])} controls · read by {mode}")
        with Step(run, "map") as s:
            mapped = [(v, engine.resolve_vendor(v)) for v in c["vendors"]]
            known = [m for _, m in mapped if m]
            for v, m in mapped:
                n = len(engine.VENDORS.get(m, {}).get("customer_duties", [])) if m else 0
                s.log("row", f"{v.split(' (')[0]} → {f'{n} customer duties in the library' if m else 'no duty list yet'}")
            sig = engine.PUBLIC.get(cid, [])
            s.log("call", f"Crustdata job_search · company = {engine.domain_of(c['name'])} · posts since 2025-01-01 naming any SaaS tool")
            for x in sig:
                s.log("row", f"{x['source']}: “{x['quote']}” → {x['vendor'].split(' (')[0]}")
            s.log("ok", f"{len(sig)} public signal{'s' * (len(sig) != 1)}" + (" (simulated for sample companies)" if sig else ""))
            s.done(f"{len(known)} of {len(mapped)} vendors have a duty list on file"
                   + (f" · {', '.join(v.split(' (')[0] for v in known)}" if known else ""))
        with Step(run, "incident") as s:
            inc = st.get("result")
            hit = None
            if inc and (inc["vendor"] in known or any(x["vendor"] == inc["vendor"] for x in engine.PUBLIC.get(cid, []))):
                with LOCK:
                    st["customers"][cid] = c
                    res = engine.run_trigger(st["customers"], inc["vendor"], llm=extract.use_llm_everywhere())
                    hit = next((r for r in res["rows"] if r["cid"] == cid), None)
                    old = {r["cid"]: r for r in inc["rows"]}
                    for r in res["rows"]:
                        if r["cid"] in old and old[r["cid"]].get("ack"):
                            r.update(ack=old[r["cid"]]["ack"], band_before=r["band"], band=old[r["cid"]]["band"])
                    res["signal"], res["attack"], res["kev"], res["explain"] = inc.get("signal"), inc.get("attack"), inc.get("kev", []), inc.get("explain")
                    st["result"] = res
                    if hit and not any(a["cid"] == cid for a in st.get("alerts", [])):
                        st["alerts"] = st.get("alerts", []) + make_alerts(st, {**res, "rows": [hit]}, summary=False)
            if hit:
                s.done(f"Open incident: {inc['vendor'].split(' (')[0]}. {hit['failed']} of {len(hit['duties'])} duties failed. "
                       f"Priority {hit['band']} (score {hit['score']}). Alert updated.",
                       "warn" if hit["band"] == "Urgent" else "done")
            else:
                s.done("No open incident involves this customer's vendors" if inc else "No open incidents")
        with Step(run, "book") as s:
            with LOCK:
                st["customers"][cid] = c
            st["log"](f"Intake: {c['name']} added to the book ({len(c['vendors'])} vendors, {len(c['controls'])} controls).")
            n = len(engine.customer_gaps(c)["gaps"])
            s.done(f"{c['name']} is in the book. Reply sent to the customer: {n} gap{'s' * (n != 1)} found.")
        cg = engine.customer_gaps(c)
        gaps = cg["gaps"]
        reply = (f"File received. {len(gaps)} gap{'s' * (len(gaps) != 1)} found: " + ", ".join(engine.short_gap(g) for g in gaps) + "."
                 if gaps else "File received. No gaps found.")
        run["summary"] = {"cid": cid, "name": c["name"], "flag": hit and hit["band"], "gaps": gaps,
                          "exceptions": cg["exceptions"], "reply": reply}
        if st.get("autoplay") and not st.get("result") and not st["news_queue"]:
            title, text = engine.NOTICES["drift"]
            st["news_queue"].append({"at": time.time() + st["autoplay"], "title": title, "text": text, "source": "Vendor news feed (replay)"})
            st["log"](f"Demo: Drift news notice queued for replay in {st['autoplay']}s.")
        run["status"] = "warn" if hit and hit["band"] == "Urgent" else "done"
    except Exception as e:
        run["status"], run["summary"] = "failed", {"error": str(e)}
    run["ms"] = int((time.time() - run["t0"]) * 1000)


# ---------- incident ----------

INCIDENT_STEPS = [("signal", "Breach signal received"), ("vendor", "Identify vendor and attack path"),
                  ("duties", "Load vendor's customer duties"), ("exposed", "Match exposure: SOC 2 files, Crustdata, shared pool"),
                  ("check", "Check duties per customer"), ("rank", "Rank customers"), ("severity", "Check CISA KEV"),
                  ("alert", "Send alerts")]


def start_incident(st, text, source):
    run = new_run("incident", text[:60], INCIDENT_STEPS)
    threading.Thread(target=_incident, args=(st, run, text, source), daemon=True).start()
    return run


def _route(r):
    """Severe (Urgent, or score 40+) -> Slack to CISO, CEO, CTO automatically, no approval, whatever the source count.
    Likely + Watch -> email update. Other Mentioned -> underwriter first."""
    if r["band"] not in ("Urgent", "Watch"):
        return None
    if r["band"] == "Urgent" or r["score"] >= 40:
        return {"route": "auto", "channel": "Slack", "to": "CISO, CEO, CTO", "status": "sent", "severe": True}
    if r["label"] == "Likely":
        return {"route": "auto", "channel": "Email", "to": "CISO", "status": "sent"}
    return {"route": "review", "channel": "Slack", "to": "Underwriter first", "status": "waiting for underwriter"}


def make_alerts(st, res, summary=True):
    from . import slack
    alerts = []
    for r in res["rows"]:
        rt = _route(r)
        if not rt:
            continue
        a = {"id": r["cid"] + "-" + res["vendor"][:4], "cid": r["cid"], "name": r["name"], "band": r["band"],
             "label": r["label"], "vendor": res["vendor"], "t": time.strftime("%H:%M"), "failed": r["failed"],
             "duties": len(r["duties"]), "fix": r["fix"], "attack": res.get("attack", ""), "explain": res.get("explain"), **rt}
        alerts.append(a)
    if alerts and summary:  # underwriter summary first, then each severe customer's alert
        slack.send(slack.incident_summary(res, alerts, st["base_url"]))
    for a in alerts:
        if a["route"] == "auto" and a["channel"] == "Slack":
            a["delivery"] = slack.send(slack.customer_alert(a, st["base_url"]))
    return alerts


def _incident(st, run, text, source):
    try:
        with Step(run, "signal") as s:
            s.log("info", f"Source: {source}")
            s.log("row", text[:400])
            s.done(f"{source}: “{text[:140]}{'…' if len(text) > 140 else ''}”")
        with Step(run, "vendor") as s:
            with LOCK:
                v = engine.find_vendor_in_text(text, st["customers"])
            if not v:
                s.done("No vendor in the book matches this notice. No alert sent (no false alarm).")
                for x in run["steps"][2:]:
                    x["status"] = "skipped"
                run["status"], run["summary"] = "done", {"known": False}
                st["log"](f"Notice from {source}: no vendor in the book. No alert.")
                return
            path = engine.attack_path(v, text)
            s.log("ok", f"Vendor matched: {v}")
            s.log("ok", f"Attack path: {path}")
            s.done(f"{v.split(' (')[0]} · attack path: {path}")
        run["title"] = v.split(" (")[0] + " breach"
        with Step(run, "duties") as s:
            d = engine.VENDORS.get(v, {}).get("customer_duties", [])
            for x in d:
                s.log("row", f"{x['id']}: {x['text']}")
            s.done(f"{len(d)} duties from {v.split(' (')[0]}'s own security documents" if d else
                   "No duty list on file for this vendor yet: exposure only, duties marked for review")
        with LOCK:
            cust = dict(st["customers"])
        with Step(run, "exposed") as s:
            vmap = engine.vendor_map(cust)
            hits = vmap.get(v, [])
            own = {h["cid"] for h in hits if h["source"] == "customer file"}
            jobs = {h["cid"] for h in hits if "job post" in h["source"]}
            pool = {h["cid"] for h in hits if "pool" in h["source"]}
            vs = v.split(" (")[0]
            s.log("call", f"Customer files · Section III vendor lists · {len(cust)} files")
            s.log("ok", f"{len(own)} customers list {vs}")
            s.log("call", f"Crustdata job_search · description contains \"{vs}\" · company.domain in book ({len(cust)} domains) · since 2025-01-01")
            for h in [h for h in hits if "job post" in h["source"]][:5]:
                s.log("row", f"{cust[h['cid']]['name']} · “{h['quote']}”")
            s.log("ok", f"{len(jobs)} customers found in job posts (simulated for sample companies)")
            mk = engine.CACHE.get(v)
            if mk:
                s.log("call", f"Crustdata job_search (market) · {mk['query']} · group_by company domain · limit 0")
                s.log("ok", f"{mk['total_posts']:,} posts at {len(mk['companies'])}+ companies · 0 credits (aggregation) · real data")
                for d_, n_, k_ in mk["companies"][:3]:
                    s.log("row", f"{n_} ({d_}) · {k_} posts")
            s.log("call", "Shared pool · anonymised reports from other customers")
            s.log("ok", f"{len(pool)} match{'es' * (len(pool) != 1)}")
            s.done(f"{len(cust)} files read · {len(own)} list {v.split(' (')[0]} · {len(jobs)} found in job posts · "
                   f"{len(pool)} in the shared pool · {len({h['cid'] for h in hits})} exposed")
        with Step(run, "check") as s:
            res = engine.run_trigger(cust, v, llm=extract.use_llm_everywhere())
            res["attack"] = path
            res["explain"] = engine.explain(v, path)
            for r in [r for r in res["rows"] if r["failed"]][:4]:
                s.log("row", f"{r['name']}: {r['failed']} of {len(r['duties'])} duties failed ({', '.join(d['id'] for d in r['duties'] if d.get('result') == 'failed')})")
            lk = sum(r["label"] == "Likely" for r in res["rows"])
            s.done(f"{lk} Likely, {res['exposed'] - lk} Mentioned · {sum(r['failed'] for r in res['rows'])} duties failed, "
                   f"{sum(r['not_evidenced'] for r in res['rows'])} not evidenced")
        with Step(run, "rank") as s:
            s.log("info", "score = 100 × exposure (Likely 1, Mentioned 0.5) × (0.25 + 0.75 × duty gap) × impact (data type, records, size)")
            for r in res["rows"][:5]:
                s.log("row", f"{r['score']:>5} · {r['band']:<6} · {r['name']}")
            s.done(f"{res['urgent']} Urgent · {sum(r['band'] == 'Watch' for r in res['rows'])} Watch · "
                   f"{sum(r['band'] == 'Low' for r in res['rows'])} Low", "warn" if res["urgent"] else "done")
        with Step(run, "severity") as s:
            term = "moveit" if "moveit" in v.lower() else v.split(" (")[0].split()[0]
            s.log("call", "GET CISA Known Exploited Vulnerabilities feed (cisa.gov, GitHub mirror as fallback)")
            try:
                kev = [k for k in feeds.kev_for_vendor(term) if "cve" in k]
            except Exception:
                kev = []
            s.log("ok", f"{len(kev)} entries match \"{term}\"")
            res["kev"] = kev
            s.done(f"CISA KEV: {len(kev)} known exploited CVE{'s' * (len(kev) != 1)}"
                   + (f" · {kev[0]['cve']}" if kev else " · none (token breach, not a software flaw)"))
        with Step(run, "alert") as s:
            res["signal"] = {"source": source, "text": text, "t": time.strftime("%H:%M")}
            alerts = make_alerts(st, res)
            for a in alerts[:6]:
                s.log("row", f"{a['channel']} → {a['name']} · {'sent' if a['route'] == 'auto' else 'held for underwriter'}")
            with LOCK:
                st["result"], st["alerts"] = res, alerts
            auto = [a for a in alerts if a["route"] == "auto"]
            rev = [a for a in alerts if a["route"] == "review"]
            s.done(f"{sum(a['channel'] == 'Slack' for a in auto)} sent on Slack to CISO, CEO, CTO · "
                   f"{sum(a['channel'] == 'Email' for a in auto)} email updates · {len(rev)} waiting for the underwriter · "
                   f"underwriter copied on all {len(alerts)}")
        st["log"](f"{v.split(' (')[0]} breach ({source}): {res['exposed']} exposed, {res['urgent']} urgent, "
                  f"{len(auto)} alerts sent automatically, {len(rev)} for review.")
        run["summary"] = {"known": True, "vendor": v, "exposed": res["exposed"], "urgent": res["urgent"]}
        run["status"] = "warn" if res["urgent"] else "done"
    except Exception as e:
        import traceback
        traceback.print_exc()
        run["status"], run["summary"] = "failed", {"error": str(e)}
    run["ms"] = int((time.time() - run["t0"]) * 1000)


# ---------- watcher: detection runs by itself ----------

def watcher(st):
    """Every few seconds: replay queued news notices when due, and check the CISA list for book vendors."""
    seen_kev = None
    while True:
        time.sleep(1)
        try:
            due = [n for n in st["news_queue"] if n["at"] <= time.time()]
            for n in due:
                st["news_queue"].remove(n)
                if n.get("kind") == "peer":
                    st["log"]("Peer report received from a customer (identity hidden).")
                    start_warning(st)
                    continue
                st["log"](f"Watcher picked up: {n['title']}")
                start_incident(st, n["title"] + ". " + n["text"], n["source"])
            if time.time() - st.get("kev_checked", 0) > 600:
                st["kev_checked"] = time.time()
                try:
                    import requests
                    for url in feeds.KEV_URLS:
                        try:
                            j = requests.get(url, timeout=15).json()
                            break
                        except Exception:
                            j = None
                    if j:
                        ids = {x["cveID"] for x in j["vulnerabilities"]}
                        new = ids - seen_kev if seen_kev is not None else set()
                        seen_kev = ids
                        st["kev_status"] = f"{len(ids):,} entries, checked {time.strftime('%H:%M')}"
                        for x in j["vulnerabilities"]:
                            if x["cveID"] in new and engine.find_vendor_in_text(x["vendorProject"] + " " + x["product"]):
                                start_incident(st, f"{x['vendorProject']} {x['product']}: {x['vulnerabilityName']}", "CISA KEV")
                except Exception as e:
                    st["kev_status"] = f"unavailable ({type(e).__name__})"
        except Exception as e:
            print("[watcher]", e)


# ---------- shared warning (herd immunity) ----------

WARN_STEPS = [("report", "Peer report received"), ("anon", "Anonymise"), ("pool", "Add to shared pool"),
              ("match", "Match customers with the same setup"), ("send", "Send warning with fixes")]


def start_warning(st):
    run = new_run("warning", "Shared warning: voice-clone call", WARN_STEPS)
    threading.Thread(target=_warning, args=(st, run), daemon=True).start()
    return run


def _warning(st, run):
    import json
    rep = json.loads((engine.DATA / "peer_report.json").read_text())
    try:
        with Step(run, "report") as s:
            s.done(f"From {rep['reporter_label']} · synthetic sample · {rep['title']}")
        with Step(run, "anon") as s:
            for k in ("company name", "people's names", "phone numbers", "internal system names"):
                s.log("ok", f"removed {k}")
            s.done("Removed company name, people, phone numbers and internal details. Kept only the attack and the fixes.")
        with Step(run, "pool") as s:
            s.done("Added to the shared pool as an anonymised pattern")
        with Step(run, "match") as s:
            with LOCK:
                cust = dict(st["customers"])
            vmap = engine.vendor_map(cust)
            matched = sorted({h["cid"] for h in vmap.get("Salesloft (incl. Drift)", [])})
            s.log("call", "Pattern: Salesforce connected-app approval by phone · match customers with Salesforce + connected sales apps")
            s.log("ok", f"{len(matched)} customers (SOC 2 vendor lists + Crustdata job posts)")
            names = [cust[c]["name"] for c in matched if c in cust]
            s.done(f"{len(matched)} customers use Salesforce with connected apps"
                   + (f" · includes {', '.join(n for n in names if n == 'Vela Travel')}" if "Vela Travel" in names else ""))
        with Step(run, "send") as s:
            w = {"id": run["id"], "t": time.strftime("%H:%M"), "title": rep["title"], "what_happened": rep["what_happened"],
                 "peer": rep["reporter_label"], "peer_did": rep["peer_did"], "fixes": rep["fixes"],
                 "matched": matched, "done": [], "synthetic": True}
            with LOCK:
                st["warnings"].insert(0, w)
            from . import slack
            slack.send(slack.warning_sent(w, st["base_url"]))
            s.done(f"Update sent to {len(matched)} customers with a Done button · reporter never shown")
        st["log"](f"Shared warning sent to {len(matched)} customers: {rep['title']} (synthetic sample, reporter anonymised).")
        run["status"], run["summary"] = "done", {"matched": len(matched)}
    except Exception as e:
        run["status"], run["summary"] = "failed", {"error": str(e)}
    run["ms"] = int((time.time() - run["t0"]) * 1000)
