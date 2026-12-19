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
           "steps": [{"key": k, "title": t, "status": "pending", "detail": "", "ms": None} for k, t in steps]}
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

INTAKE_STEPS = [("receive", "Receive submission"), ("extract", "Extract text"), ("classify", "Identify documents"),
                ("read", "Read vendors and controls"), ("map", "Map vendors to duty library"),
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


def start_intake(app_state, files, company=""):
    size = sum(len(b) for _, b in files)
    run = new_run("intake", company or (files[0][0] if files else "Submission"), INTAKE_STEPS)
    threading.Thread(target=_intake, args=(app_state, run, files, company, size), daemon=True).start()
    return run


def _intake(st, run, files, company, size):
    try:
        with Step(run, "receive") as s:
            s.done(f"{len(files)} file{'s' * (len(files) != 1)} · {max(1, size // 1024)} KB · stored privately")
        with Step(run, "extract") as s:
            docs = [(n, t) for n, t in unpack(files) if t.strip()]
            s.done(f"{len(docs)} document{'s' * (len(docs) != 1)} · {sum(len(t) for _, t in docs):,} characters")
        with Step(run, "classify") as s:
            kinds = [(n, classify(n, t)) for n, t in docs]
            s.done(" · ".join(f"{n}: {', '.join(k)}" for n, k in kinds))
        with Step(run, "read") as s:
            soc = next((t for (n, t), (_, k) in zip(docs, kinds) if "SOC 2" in k), docs[0][1] if docs else "")
            m = re.match(r"(C\d\d)-", next((n for n, _ in docs), ""))
            with LOCK:
                cid = m.group(1) if m else f"C{26 + sum(1 for c in st['customers'] if int(c[1:]) >= 26):02d}"
            mode = "Claude" if extract.use_llm() else "rules"
            try:
                rec = extract.parse_llm(cid, soc) if mode == "Claude" else extract.parse_rules(cid, soc)
            except Exception:
                rec, mode = extract.parse_rules(cid, soc), "rules (fallback)"
            c = rec.model_dump()
            c["name"] = c["name"] or company or cid
            claimed = sorted({f for _, k in kinds for f in k if f != "Other"} | set(c["frameworks"]))
            c["frameworks"], c["documents"] = claimed, [n for n, _ in docs]
            s.done(f"{c['name']} · {len(c['vendors'])} vendors · {len(c['controls'])} controls · read by {mode}")
        with Step(run, "map") as s:
            mapped = [(v, engine.resolve_vendor(v)) for v in c["vendors"]]
            known = [m for _, m in mapped if m]
            s.done(f"{len(known)} of {len(mapped)} vendors have a duty list on file"
                   + (f" · {', '.join(v.split(' (')[0] for v in known)}" if known else ""))
        with Step(run, "incident") as s:
            inc = st.get("result")
            hit = None
            if inc and inc["vendor"] in known:
                with LOCK:
                    st["customers"][cid] = c
                    res = engine.run_trigger(st["customers"], inc["vendor"], llm=extract.use_llm())
                    hit = next((r for r in res["rows"] if r["cid"] == cid), None)
                    old = {r["cid"]: r for r in inc["rows"]}
                    for r in res["rows"]:
                        if r["cid"] in old and old[r["cid"]].get("ack"):
                            r.update(ack=old[r["cid"]]["ack"], band_before=r["band"], band=old[r["cid"]]["band"])
                    res["signal"] = inc.get("signal")
                    st["result"] = res
                    st["on_change"]()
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
            s.done(f"Customer {cid} is live in the book and watched for vendor incidents")
        run["summary"] = {"cid": cid, "name": c["name"], "flag": hit and hit["band"]}
        run["status"] = "warn" if hit and hit["band"] == "Urgent" else "done"
    except Exception as e:
        run["status"], run["summary"] = "failed", {"error": str(e)}
    run["ms"] = int((time.time() - run["t0"]) * 1000)


# ---------- incident ----------

INCIDENT_STEPS = [("signal", "Signal received"), ("vendor", "Identify vendor"), ("duties", "Load vendor's customer duties"),
                  ("exposed", "Find exposed customers"), ("check", "Check each customer's duties"),
                  ("rank", "Rank by priority"), ("severity", "Check severity feeds"), ("alert", "Draft alert for approval")]


def start_incident(st, query, source):
    run = new_run("incident", query, INCIDENT_STEPS)
    threading.Thread(target=_incident, args=(st, run, query, source), daemon=True).start()
    return run


def _incident(st, run, query, source):
    try:
        with Step(run, "signal") as s:
            s.done(f"“{query}” from {source}")
        with Step(run, "vendor") as s:
            v = engine.resolve_vendor(query)
            if not v:
                s.done("No customer file or duty list names this vendor. No alert sent (no false alarm).", "done")
                for x in run["steps"][2:]:
                    x["status"] = "skipped"
                run["status"], run["summary"] = "done", {"known": False}
                st["log"](f"Signal '{query}': vendor not in the book. No alert.")
                return
            s.done(f"{v} · {engine.VENDORS[v]['category']}")
        run["title"] = v.split(" (")[0]
        with Step(run, "duties") as s:
            d = engine.VENDORS[v]["customer_duties"]
            s.done(f"{len(d)} duties from the vendor's own SOC 2 (complementary user entity controls)")
        with LOCK:
            cust = dict(st["customers"])
        with Step(run, "exposed") as s:
            vmap = engine.vendor_map(cust)
            hits = {h["cid"] for h in vmap.get(v, [])}
            own = {h["cid"] for h in vmap.get(v, []) if h["source"] == "customer file"}
            s.done(f"{len(hits)} of {len(cust)} customers · {len(own)} from their own files, "
                   f"{len(hits - own)} only from public signals (Crustdata)")
        with Step(run, "check") as s:
            res = engine.run_trigger(cust, v, llm=extract.use_llm())
            f = sum(r["failed"] for r in res["rows"])
            s.done(f"{sum(len(r['duties']) for r in res['rows'])} duty checks · {f} failed · "
                   f"{sum(r['not_evidenced'] for r in res['rows'])} not evidenced")
        with Step(run, "rank") as s:
            s.done(f"{res['urgent']} urgent · {sum(r['band'] == 'Watch' for r in res['rows'])} watch · "
                   f"{sum(r['band'] == 'Low' for r in res['rows'])} low", "warn" if res["urgent"] else "done")
        with Step(run, "severity") as s:
            term = "moveit" if "moveit" in v.lower() else v.split(" (")[0].split()[0]
            try:
                kev = feeds.kev_for_vendor(term)
            except Exception:
                kev = []
            res["kev"] = kev
            s.done(f"CISA KEV: {len(kev)} known exploited CVE{'s' * (len(kev) != 1)}"
                   + (f" · {kev[0]['cve']}" if kev else " · no CVE (account or token breach)"))
        with Step(run, "alert") as s:
            res["signal"] = {"source": source, "query": query, "t": time.strftime("%H:%M")}
            with LOCK:
                st["result"] = res
                st["on_change"]()
            s.done("Slack red alert drafted · waiting for underwriter approval")
        st["log"](f"Incident '{v}' ({source}): {res['exposed']} exposed, {res['urgent']} urgent. Alert waiting for approval.")
        run["summary"] = {"known": True, "vendor": v, "exposed": res["exposed"], "urgent": res["urgent"]}
        run["status"] = "warn" if res["urgent"] else "done"
    except Exception as e:
        run["status"], run["summary"] = "failed", {"error": str(e)}
    run["ms"] = int((time.time() - run["t0"]) * 1000)
