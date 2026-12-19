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
    "CUEC-MS1": ["mfa", "legacy auth"], "CUEC-MS2": ["consent", "third-party app"], "CUEC-GW1": ["2-step", "mfa"],
    "CUEC-GW2": ["third-party app"], "CUEC-SK1": ["sso", "leaver"], "CUEC-SK2": ["app approval", "integration"],
    "CUEC-ZM1": ["sso", "mfa"], "CUEC-ZM2": ["patch", "update"], "CUEC-GH1": ["mfa"], "CUEC-GH2": ["token", "deploy key"],
    "CUEC-CF1": ["mfa", "api token"], "CUEC-CF2": ["rotate", "token"], "CUEC-ZD1": ["sso", "leaver"], "CUEC-ZD2": ["token"],
    "CUEC-HS1": ["2fa", "mfa"], "CUEC-HS2": ["connected app", "token"],
    "CUEC-SL1": ["oauth", "scope"], "CUEC-SL2": ["token", "api key", "rotate"], "CUEC-SL3": ["connected-app", "export", "crm"],
    "CUEC-OK1": ["mfa", "admin"], "CUEC-OK2": ["admin session", "support access"],
    "CUEC-SF1": ["mfa", "service user"], "CUEC-SF2": ["network polic", "ip range"],
    "CUEC-MV1": ["patch"], "CUEC-MV2": ["internet", "admin interface"],
    "CUEC-AD1": ["leaver", "payroll access"], "CUEC-AD2": ["mfa", "payroll"],
    "CUEC-CC1": ["secret", "vault"], "CUEC-AW1": ["cloudtrail", "root"], "CUEC-AT1": ["sso", "leaver"],
}


def imperative(t: str) -> str:
    """'Customer rotates tokens ...' -> 'Rotate tokens ...' for messages to customers."""
    w = t.replace("Customer ", "", 1).split(" ", 1)
    head, rest = w[0], (w[1] if len(w) > 1 else "")
    head = {"does": "do"}.get(head, head[:-3] + "y" if head.endswith("ies") else head[:-1] if head.endswith("s") else head)
    rest = rest.replace(" its ", " your ").replace(" and alerts on ", " and alert on ").replace(" and reviews ", " and review ").replace(" and removes ", " and remove ").replace(" and can ", " and make sure you can ")
    return (head[:1].upper() + head[1:] + " " + rest).strip()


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
    size = min(1.0, math.log10(max(c.get("headcount") or 10, 10)) / 4)  # headcount band
    return round(sens * vol * (0.7 + 0.3 * size), 3)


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


_DUTY = {}  # (cid, vendor, controls) -> findings: one Claude call per customer and vendor


def duty_check(c, vendor, llm=False):
    if llm:
        key = (c["id"], vendor, json.dumps(c["controls"], sort_keys=True))
        if key in _DUTY:
            return _DUTY[key]
        try:
            _DUTY[key] = duty_check_llm(c, vendor)
            return _DUTY[key]
        except Exception as e:
            print(f"[duty] LLM failed ({type(e).__name__}), using rules")
    return duty_check_rules(c, vendor)


def run_trigger(customers: dict, vendor: str, llm=False) -> dict:
    vmap = vendor_map(customers)
    hits = {}
    for h in vmap.get(vendor, []):
        hits.setdefault(h["cid"], []).append(h)
    if llm and vendor in VENDORS:  # warm the Claude duty checks in parallel
        from concurrent.futures import ThreadPoolExecutor
        todo = [customers[cid] for cid in hits if not customers[cid].get("synthetic_filler")]
        with ThreadPoolExecutor(max_workers=10) as ex:
            list(ex.map(lambda c: duty_check(c, vendor, True), todo))
    rows = []
    for cid, ev in hits.items():
        c = customers[cid]
        sources = {e["source"] for e in ev}
        label = "Likely" if ("customer file" in sources or len(sources) >= 2) else "Mentioned"
        exposure = 1.0 if label == "Likely" else 0.5
        duties = duty_check(c, vendor, llm and not c.get("synthetic_filler")) if vendor in VENDORS else []
        n = max(len(duties), 1)
        failed = sum(d["result"] == "failed" for d in duties)
        missing = sum(d["result"] == "not evidenced" for d in duties)
        gap = (failed + 0.6 * missing) / n if duties else 0.5
        imp = impact(c)
        score = round(100 * exposure * (0.25 + 0.75 * gap) * imp)
        band = "Urgent" if failed and score >= 25 else ("Watch" if (failed or missing or (not duties and label == "Likely")) else "Low")
        undeclared = "customer file" not in sources
        fix = [imperative(d["text"]) for d in duties if d["result"] != "done"]
        rows.append({"cid": cid, "name": c["name"], "industry": c["industry"], "label": label, "evidence": ev,
                     "duties": duties, "failed": failed, "not_evidenced": missing, "impact": imp, "score": score,
                     "band": band, "undeclared_vendor": undeclared, "data_type": c["data_type"],
                     "records_held": c["records_held"], "fix": fix, "ack": None})
    order = {"Urgent": 0, "Watch": 1, "Low": 2}
    rows.sort(key=lambda r: (order[r["band"]], -r["score"]))
    info = VENDORS.get(vendor, {"category": "Not in the duty library yet", "customer_duties": []})
    return {"vendor": vendor, "category": info["category"], "duties": info["customer_duties"],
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
    if not key or os.environ.get("CRUSTDATA_LIVE") != "1":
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
        if not comps:
            return None  # unexpected shape: use the saved real data instead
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


# ---------- breach notices: vendor + attack path ----------
ALIASES = {"drift": "Salesloft (incl. Drift)", "salesloft": "Salesloft (incl. Drift)", "moveit": "Progress MOVEit Transfer",
           "okta": "Okta", "snowflake": "Snowflake", "circleci": "CircleCI", "adp": "ADP", "aws": "Amazon Web Services",
           "amazon web services": "Amazon Web Services", "atlassian": "Atlassian Cloud", "jira": "Atlassian Cloud",
           "microsoft 365": "Microsoft 365", "office 365": "Microsoft 365", "microsoft": "Microsoft 365", "google workspace": "Google Workspace",
           "gmail": "Google Workspace", "slack": "Slack", "zoom": "Zoom", "github": "GitHub", "cloudflare": "Cloudflare",
           "zendesk": "Zendesk", "hubspot": "HubSpot"}
ATTACK = {
    "Salesloft (incl. Drift)": "Stolen OAuth tokens from the Drift integration used to export data from customers' Salesforce",
    "Progress MOVEit Transfer": "SQL injection in the internet-facing MOVEit Transfer web app, files stolen",
    "Okta": "Support-system access exposed admin session tokens",
    "Snowflake": "Stolen passwords used on accounts without MFA",
    "CircleCI": "Malware on an engineer's laptop stole session tokens; customer secrets exposed",
    "ADP": "Account takeover of payroll admin logins",
    "Amazon Web Services": "Leaked access keys used against customer accounts",
    "Atlassian Cloud": "Stolen API tokens used to read tickets and pages",
    "Microsoft 365": "Consent phishing: malicious app granted mailbox access",
    "Google Workspace": "Malicious third-party app with broad Google data access",
    "Slack": "Stolen session tokens used to read channels",
    "Zoom": "Unpatched client flaw used for remote code execution",
    "GitHub": "Leaked personal access tokens used to clone private repos",
    "Cloudflare": "Stolen API tokens used to change DNS and access settings",
    "Zendesk": "Stolen API tokens used to export support tickets",
    "HubSpot": "Account takeover of CRM users without 2FA",
}
NOTICES = {
    "drift": ("Salesloft security update (replayed from 26 Aug 2025)",
              "We identified a security issue in the Drift application. Between 8 and 18 August a threat actor used OAuth "
              "tokens from the Drift integration with Salesforce to export data from some customers' Salesforce instances. "
              "We have revoked Drift's connections to Salesforce. Customers should rotate API keys and credentials "
              "connected to Drift and review Salesforce logs for unusual exports."),
}


# ---------- plain-language explainer for people who don't know the breach ----------
PLAIN_VENDOR = {
    "Salesloft (incl. Drift)": "Salesloft is software sales teams use to email and call possible buyers. Drift is its chat bot on company websites. Both connect to Salesforce, where a company keeps its customer list and deals.",
    "Okta": "Okta is the login service many companies use so staff sign in once to all their work apps.",
    "Snowflake": "Snowflake is a cloud database where companies store large amounts of business data.",
    "Progress MOVEit Transfer": "MOVEit is software companies use to send large files, such as payroll or patient files, to partners.",
    "ADP": "ADP runs payroll: it holds staff names, bank details and salaries.",
    "CircleCI": "CircleCI builds and tests a company's code automatically, so it holds keys to their systems.",
    "Amazon Web Services": "AWS rents out the servers many companies run their apps and data on.",
    "Atlassian Cloud": "Atlassian (Jira, Confluence) is where teams keep tickets, plans and internal notes.",
    "Microsoft 365": "Microsoft 365 is company email, documents and calendars.",
    "Google Workspace": "Google Workspace is company email (Gmail), documents and drive.",
    "Slack": "Slack is the chat app teams use for internal messages.",
    "Zoom": "Zoom is the video meeting app.",
    "GitHub": "GitHub is where companies store their source code.",
    "Cloudflare": "Cloudflare sits in front of a company's website to keep it fast and protected.",
    "Zendesk": "Zendesk is the help desk where support teams answer customer tickets.",
    "HubSpot": "HubSpot is a marketing and sales system that holds contact lists.",
}
PLAIN_HAPPENED = {
    "Salesloft (incl. Drift)": "In August 2025 attackers stole the digital keys Drift used to log in to its customers' Salesforce. With those keys they copied customer records, and any passwords or keys stored in them, without needing anyone's password.",
}


def domain_of(name: str) -> str:
    import re
    return re.sub(r"[^a-z0-9]+", "", (name or "").lower().replace("&", "and")) + ".example"


def explain(vendor: str, path: str = "") -> dict:
    """Four plain sentences so someone who never heard of this breach can follow it."""
    v = vendor.split(" (")[0]
    cat = VENDORS.get(vendor, {}).get("category", "software")
    return {
        "vendor": v,
        "what": PLAIN_VENDOR.get(vendor, f"{v} is {cat.lower()} software that many companies use."),
        "happened": PLAIN_HAPPENED.get(vendor, f"{v} was hacked. How the attackers got in: {path[:1].lower() + path[1:] if path else 'not stated yet'}."),
        "why": f"When one supplier is hacked, every company that uses it can be hit at once. An insurer needs to know, within minutes, which of its customers use {v}, because those are the claims that could come next.",
        "duties": f"{v}'s own security report lists steps each customer must take themselves, such as limiting what connected apps can reach. Customers who skipped those steps are hit hardest, so they go to the top.",
    }


def find_vendor_in_text(text: str, customers: dict = None):
    """Vendor named in a notice: known aliases first, then any vendor declared in any customer file."""
    import re
    low = " " + re.sub(r"[^a-z0-9 ]", " ", text.lower()) + " "
    for k, v in sorted(ALIASES.items(), key=lambda x: -len(x[0])):
        if f" {k} " in low:
            return v
    v = resolve_vendor(text)
    if v:
        return v
    for c in (customers or {}).values():
        for name in c.get("vendors", []):
            key = name.split(" (")[0].lower()
            if len(key) >= 4 and f" {key} " in low:
                return name
    return None


def attack_path(vendor: str, text: str) -> str:
    low = text.lower()
    if "oauth" in low and "token" in low:
        tgt = "Salesforce" if "salesforce" in low else "connected apps"
        return f"Stolen OAuth tokens used to reach {tgt} and export data"
    if "sql injection" in low:
        return "SQL injection in an internet-facing app, files stolen"
    return ATTACK.get(vendor, "Not stated in the notice")


def customer_gaps(c: dict) -> dict:
    """What a customer sees right after upload. gaps = problems with the file itself; exceptions = failed controls."""
    gaps = []
    for s in PUBLIC.get(c["id"], []):
        v = s["vendor"].split(" (")[0]
        if s["vendor"] not in c["vendors"] and not any(v in x for x in c["vendors"]):
            what = "Salesforce" if "salesforce" in s["quote"].lower() else v
            gaps.append({"type": "Vendor not declared", "text": f"{what} is used by your team (seen in {s['source'].split(' (')[0]}s) but is not listed in your SOC 2"})
            break
    try:
        y, m = map(int, c["period_end"].split("-"))
        ey, em = y + 1, m  # a SOC 2 report is treated as current for 12 months after its period ends
        left = (ey - TODAY.year) * 12 + em - TODAY.month
        month = date(ey, em, 1).strftime("%B %Y")
        if left < 0:
            gaps.append({"type": "SOC 2 expired", "text": f"Your SOC 2 expired in {month}. Please upload a new one"})
        elif left <= 4:
            gaps.append({"type": "SOC 2 expiring", "text": f"Your SOC 2 expires in {month}"})
    except Exception:
        gaps.append({"type": "Period unclear", "text": "We could not find the report period"})
    if c["opinion"] == "qualified":
        gaps.append({"type": "Qualified opinion", "text": "Your auditor found control failures"})
    exc = [{"id": x["id"], "text": x["text"], "status": x["status"]} for x in c["controls"] if x["status"] != "in place"]
    return {"gaps": gaps, "exceptions": exc}


def short_gap(g):
    return {"Vendor not declared": lambda: g["text"].split(" is used")[0] + " not declared",
            "SOC 2 expiring": lambda: "SOC 2 " + g["text"].split("SOC 2 ")[1],
            }.get(g["type"], lambda: g["type"])()


# ---------- synthetic book filler (to a 300-customer book) ----------
def generate_customers(start: int, n: int, seed: int = 7) -> dict:
    import random
    rnd = random.Random(seed)
    first = ["North", "Blue", "Silver", "Red", "Green", "High", "Clear", "Bright", "Stone", "River", "Oak", "Iron", "Sun", "Lake",
             "Cedar", "Maple", "Falcon", "Copper", "Harbor", "Summit", "Pine", "Coral", "Amber", "Ivory", "Orbit", "Prairie"]
    second = ["field", "gate", "point", "ridge", "wave", "line", "stone", "bridge", "works", "path", "brook", "crest", "view", "dale"]
    kinds = [("Health", "patient records"), ("Fintech", "bank and card data"), ("SaaS", "business data and PII"),
             ("Retail", "customer contact and card data"), ("Logistics", "shipment and contact data"), ("Legal", "legal case files"),
             ("Education", "student records"), ("Media", "subscriber contact data"), ("HR software", "payroll and HR data"),
             ("Manufacturing", "IP and supplier data"), ("Travel", "traveller passports and PII"), ("Insurance", "policyholder PII")]
    suffix = ["Group", "Labs", "Systems", "Health", "Partners", "Co", "Tech", "Services", "Digital", "Holdings"]
    use = {"Amazon Web Services": .9, "Okta": .6, "Atlassian Cloud": .6, "ADP": .4, "Snowflake": .3,
           "Salesloft (incl. Drift)": .16, "CircleCI": .25, "Progress MOVEit Transfer": .1, "Microsoft 365": .55,
           "Google Workspace": .4, "Slack": .6, "Zoom": .5, "GitHub": .35, "Cloudflare": .3, "Zendesk": .25, "HubSpot": .25}
    out, used = {}, set()
    for i in range(start, start + n):
        while True:
            a, b = rnd.choice(first), rnd.choice(second)
            nm = f"{a}{b} {rnd.choice(suffix)}"
            if nm not in used and a.lower() != b:
                used.add(nm)
                break
        ind, dt = rnd.choice(kinds)
        vendors = [v for v, p in use.items() if rnd.random() < p]
        controls = []
        for v in vendors:
            for d in VENDORS[v]["customer_duties"]:
                r = rnd.random()
                st = "in place" if r < .93 else ("exception" if r < .97 else "not in place")
                controls.append({"id": d["id"], "vendor": v, "text": d["text"], "status": st})
        cid = f"C{i:03d}"
        out[cid] = {"id": cid, "name": nm, "industry": ind, "headcount": rnd.randint(40, 6000),
                    "records_held": rnd.choice([20_000, 50_000, 120_000, 400_000, 900_000, 2_000_000]), "data_type": dt,
                    "frameworks": ["SOC 2 Type II"] + rnd.sample(["GDPR", "CCPA", "ISO 27001", "HIPAA", "PDPL", "VPAT"], 2),
                    "period_end": f"{rnd.choice([2025, 2026, 2026, 2026])}-{rnd.randint(1, 11):02d}",
                    "opinion": "qualified" if rnd.random() < .03 else "unqualified", "vendors": vendors,
                    "controls": controls, "synthetic_filler": True}
        if "Salesloft (incl. Drift)" not in vendors and rnd.random() < .05:
            PUBLIC.setdefault(cid, []).append({"vendor": "Salesloft (incl. Drift)", "source": "job post (simulated)",
                                               "quote": rnd.choice(["Experience with Salesloft cadences a plus.",
                                                                    "Our SDR stack: Salesforce, Salesloft, Gong.",
                                                                    "You'll manage Drift chat routing for inbound leads."])})
    return out
