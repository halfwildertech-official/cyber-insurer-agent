"""Vendor map, breach trigger, vendor-duty check, ranking, gaps and trends."""
import json
import math
import os
from collections import Counter
from datetime import date
from pathlib import Path

DATA = Path(__file__).resolve().parent.parent / "data"
VENDORS = json.loads((DATA / "sample-soc2" / "vendor-duties.json").read_text())["vendors"]
PUBLIC = {k: v for k, v in json.loads((DATA / "public_signals.json").read_text()).items() if not k.startswith("_")}
CACHE = json.loads((DATA / "crustdata_cache.json").read_text())
TODAY = date(2026, 12, 19)

# Keywords that tie a general control finding to a vendor duty (used by the rules matcher).
DUTY_WORDS = {
    "CUEC-SL1": ["oauth", "scope"], "CUEC-SL2": ["token", "api key", "rotate"], "CUEC-SL3": ["connected-app", "export", "crm"],
    "CUEC-OK1": ["mfa", "admin"], "CUEC-OK2": ["admin session", "support access"],
    "CUEC-SF1": ["mfa", "service user"], "CUEC-SF2": ["network polic", "ip range"],
    "CUEC-MV1": ["patch"], "CUEC-MV2": ["internet", "admin interface"],
    "CUEC-AD1": ["leaver", "payroll access"], "CUEC-AD2": ["mfa", "payroll"],
    "CUEC-CC1": ["secret", "vault"], "CUEC-AW1": ["cloudtrail", "root"], "CUEC-AT1": ["sso", "leaver"],
}


def resolve_vendor(q: str):
    q = q.lower().strip()
    for name in VENDORS:
        if q and (q in name.lower() or name.lower().split(" (")[0] in q):
            return name
    if q in ("drift", "salesloft drift"):
        return "Salesloft (incl. Drift)"
    return None


def vendor_map(customers: dict) -> dict:
    """vendor -> list of {cid, source, quote}. Source 1: customer's own file. Source 2: public signals (Crustdata)."""
    m = {}
    for cid, c in customers.items():
        for v in c["vendors"]:
            m.setdefault(v, []).append({"cid": cid, "source": "customer file", "quote": f"Listed in Section III: {v}"})
    for cid, sigs in PUBLIC.items():
        if cid not in customers:
            continue
        for s in sigs:
            m.setdefault(s["vendor"], []).append({"cid": cid, "source": s["source"], "quote": s["quote"]})
    return m


SENSITIVITY = [("health", 1.0), ("patient", 1.0), ("clinical", 1.0), ("card", 0.9), ("bank", 0.9), ("financial", 0.85),
               ("payroll", 0.85), ("passport", 0.8), ("student", 0.75), ("legal", 0.75), ("pii", 0.7), ("tenant", 0.7),
               ("security logs", 0.6), ("ip", 0.5), ("business data", 0.5), ("contact", 0.4)]


def impact(c: dict) -> float:
    dt = c["data_type"].lower()
    sens = max([w for k, w in SENSITIVITY if k in dt] or [0.4])
    vol = min(1.0, max(0.2, math.log10(max(c["records_held"], 10)) / math.log10(4_000_000)))
    return round(sens * vol, 3)


def duty_check_rules(c: dict, vendor: str) -> list:
    duties = VENDORS[vendor]["customer_duties"]
    by_id = {x["id"]: x for x in c["controls"]}
    general = [x for x in c["controls"] if x["status"] != "in place" and not x["id"].startswith("CUEC")]
    out = []
    for d in duties:
        ctl = by_id.get(d["id"])
        if ctl:
            st = "done" if ctl["status"] == "in place" else "failed"
            out.append({**d, "result": st, "evidence": f"{ctl['id']}: {ctl['status']}"})
            continue
        hit = next((g for g in general if any(w in g["text"].lower() for w in DUTY_WORDS.get(d["id"], []))), None)
        if hit:
            out.append({**d, "result": "failed", "evidence": f"{hit['id']} ({hit['status']}): {hit['text']}"})
        else:
            out.append({**d, "result": "not evidenced", "evidence": "No control in the file covers this duty."})
    return out


def duty_check_llm(c: dict, vendor: str) -> list:
    import anthropic
    from pydantic import BaseModel
    from typing import List, Literal

    class Finding(BaseModel):
        id: str
        result: Literal["done", "failed", "not evidenced"]
        evidence: str

    class Findings(BaseModel):
        findings: List[Finding]

    duties = VENDORS[vendor]["customer_duties"]
    client = anthropic.Anthropic()
    resp = client.messages.parse(
        model=os.environ.get("CLAUDE_MODEL", "claude-opus-5-5"),
        max_tokens=16000,
        output_config={"effort": "low"},
        messages=[{"role": "user", "content": (
            f"{vendor} was breached. Its SOC 2 says customers must do these duties:\n{json.dumps(duties, indent=1)}\n\n"
            f"Here is one insured customer's control evidence:\n{json.dumps(c['controls'], indent=1)}\n\n"
            "For each duty: 'done' only if a control shows it in place and tested; 'failed' if a control covering it "
            "shows an exception or is not in place (a general finding counts if it clearly covers the duty); "
            "otherwise 'not evidenced'. evidence = the control id and its words, or why nothing covers it."
        )}],
        output_format=Findings,
    )
    if resp.parsed_output is None:
        return duty_check_rules(c, vendor)
    got = {f.id: f for f in resp.parsed_output.findings}
    return [{**d, "result": got[d["id"]].result if d["id"] in got else "not evidenced",
             "evidence": got[d["id"]].evidence if d["id"] in got else "Not assessed."} for d in duties]


def duty_check(c, vendor, llm=False):
    if llm:
        try:
            return duty_check_llm(c, vendor)
        except Exception as e:
            print(f"[duty] LLM failed ({type(e).__name__}), using rules")
    return duty_check_rules(c, vendor)


def run_trigger(customers: dict, vendor: str, llm=False) -> dict:
    vmap = vendor_map(customers)
    hits = {}
    for h in vmap.get(vendor, []):
        hits.setdefault(h["cid"], []).append(h)
    rows = []
    for cid, ev in hits.items():
        c = customers[cid]
        sources = {e["source"] for e in ev}
        label = "Likely" if ("customer file" in sources or len(sources) >= 2) else "Mentioned"
        exposure = 1.0 if label == "Likely" else 0.6
        duties = duty_check(c, vendor, llm)
        n = max(len(duties), 1)
        failed = sum(d["result"] == "failed" for d in duties)
        missing = sum(d["result"] == "not evidenced" for d in duties)
        gap = (failed + 0.6 * missing) / n
        imp = impact(c)
        score = round(100 * exposure * (0.25 + 0.75 * gap) * imp)
        band = "Urgent" if failed and score >= 25 else ("Watch" if (failed or missing) else "Low")
        undeclared = "customer file" not in sources
        fix = [d["text"] for d in duties if d["result"] != "done"]
        rows.append({"cid": cid, "name": c["name"], "industry": c["industry"], "label": label, "evidence": ev,
                     "duties": duties, "failed": failed, "not_evidenced": missing, "impact": imp, "score": score,
                     "band": band, "undeclared_vendor": undeclared, "data_type": c["data_type"],
                     "records_held": c["records_held"], "fix": fix, "ack": None})
    order = {"Urgent": 0, "Watch": 1, "Low": 2}
    rows.sort(key=lambda r: (order[r["band"]], -r["score"]))
    return {"vendor": vendor, "category": VENDORS[vendor]["category"], "duties": VENDORS[vendor]["customer_duties"],
            "exposed": len(rows), "urgent": sum(r["band"] == "Urgent" for r in rows), "rows": rows,
            "book_size": len(customers)}


def gaps(customers: dict) -> list:
    out = []
    for cid, c in customers.items():
        y, m = map(int, c["period_end"].split("-"))
        age = (TODAY.year - y) * 12 + TODAY.month - m
        if age > 12:
            out.append({"cid": cid, "name": c["name"], "type": "Expired report", "detail": f"SOC 2 period ended {c['period_end']} ({age} months ago)"})
        if c["opinion"] == "qualified":
            out.append({"cid": cid, "name": c["name"], "type": "Qualified opinion", "detail": "Auditor found control failures"})
        for s in PUBLIC.get(cid, []):
            if s["vendor"] not in c["vendors"]:
                out.append({"cid": cid, "name": c["name"], "type": "Undeclared vendor", "detail": f"{s['vendor']}: {s['quote']}"})
    return out


def trends(customers: dict) -> list:
    """Most common failed controls across the book (anonymised counts)."""
    cnt, txt = Counter(), {}
    for c in customers.values():
        for x in c["controls"]:
            if x["status"] != "in place":
                cnt[x["id"]] += 1
                txt[x["id"]] = (x["vendor"], x["text"])
    return [{"control": k, "vendor": txt[k][0], "text": txt[k][1], "customers": n, "of": len(customers)}
            for k, n in cnt.most_common(6)]


def outside_book(vendor: str) -> dict:
    """Companies outside the book that use the breached vendor (real Crustdata data, live if a key is set)."""
    live = crustdata_live_companies(vendor)
    if live:
        return live
    c = CACHE.get(vendor)
    if not c:
        return {"vendor": vendor, "source": "none", "companies": []}
    vict = c.get("later_named_victims", {})
    return {"vendor": vendor, "source": "Crustdata (cached " + c["query"] + ")", "total_posts": c["total_posts"],
            "companies": [{"domain": d, "name": n, "posts": k, "later_named_victim": vict.get(d)} for d, n, k in c["companies"]]}


def crustdata_live_companies(vendor: str):
    key = os.environ.get("CRUSTDATA_API_KEY")
    if not key:
        return None
    import requests
    term = vendor.split(" (")[0]
    body = {"filters": {"op": "and", "conditions": [
        {"field": "content.description", "type": "[.]", "value": term},
        {"field": "metadata.date_added", "type": ">", "value": "2025-01-01"}]},
        "limit": 0, "aggregations": [{"type": "count"},
                                     {"type": "group_by", "field": "company.basic_info.primary_domain", "agg": "count", "size": 40}]}
    try:
        r = requests.post("https://api.crustdata.com/job/search", json=body, timeout=20,
                          headers={"Authorization": f"Bearer {key}", "x-api-version": "2025-11-01"})
        r.raise_for_status()
        j = r.json()
        aggs = j.get("aggregations") or {}
        buckets = []
        for a in (aggs if isinstance(aggs, list) else aggs.values()):
            if isinstance(a, dict) and "buckets" in a:
                buckets = a["buckets"]
        comps = [{"domain": b.get("key"), "name": b.get("company_name", b.get("key")), "posts": b.get("count", b.get("doc_count")),
                  "later_named_victim": None} for b in buckets if b.get("key")]
        return {"vendor": vendor, "source": "Crustdata live job search", "total_posts": j.get("total_count"), "companies": comps}
    except Exception as e:
        print(f"[crustdata] live call failed: {e}")
        return None


def outreach_draft(company: str, vendor: str) -> str:
    v = vendor.split(" (")[0]
    return (f"Subject: Free exposure check after the {v} incident\n\n"
            f"Hi {company} team,\n\nPublic job listings suggest your team uses {v}, which reported a security incident. "
            f"{v}'s own security documentation asks customers to limit integration permissions, rotate integration tokens, "
            "and monitor connected-app activity.\n\nWe're offering a free, no-obligation exposure check: a short list of what "
            "to verify and how. If useful, we can also talk about cyber cover going forward (incidents already under way "
            "aren't covered by new policies).\n\nReply STOP to opt out.\n")
