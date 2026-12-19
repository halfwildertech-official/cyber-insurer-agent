"""Read customer compliance files into structured records.

Two modes:
- LLM (default when Claude credentials are available): Claude reads the messy report
  and returns a validated JSON record.
- Rules (fallback, no key needed): a parser for the sample report layout, so the demo
  never depends on the network.
"""
import json
import os
import re
from pathlib import Path
from typing import List, Literal

from pydantic import BaseModel

DATA = Path(__file__).resolve().parent.parent / "data"
REPORTS = DATA / "sample-soc2" / "reports"


class Control(BaseModel):
    id: str
    vendor: str
    text: str
    status: Literal["in place", "exception", "not in place", "not tested"]


class CustomerFile(BaseModel):
    id: str
    name: str
    industry: str
    headcount: int
    records_held: int
    data_type: str
    frameworks: List[str]
    period_end: str
    opinion: Literal["unqualified", "qualified", "adverse", "unknown"]
    vendors: List[str]
    controls: List[Control]


def _norm_status(s: str) -> str:
    s = s.lower()
    if "no exception" in s or s.strip() in ("in place", "done"):
        return "in place"
    if "not in place" in s:
        return "not in place"
    if "exception" in s:
        return "exception"
    if "not tested" in s:
        return "not tested"
    return "in place"


def parse_rules(cid: str, text: str) -> CustomerFile:
    def grab(pat, default=""):
        m = re.search(pat, text)
        return m.group(1).strip() if m else default

    org = grab(r"\*\*Service organisation:\*\*\s*(.+)")
    name = org.split(" (")[0]
    industry = grab(r"\(([^,]+),")
    head = int(grab(r"about (\d+) staff", "0"))
    period = grab(r"\*\*Review period ends:\*\*\s*([0-9-]+)")
    opinion = grab(r"\*\*Auditor opinion:\*\*\s*(\w+)", "unknown").lower()
    fw = ["SOC 2 Type II"] + [f.strip() for f in grab(r"\*\*Other frameworks claimed:\*\*\s*(.+)").split(",") if f.strip()]
    rec = int(grab(r"about ([\d,]+) records", "0").replace(",", ""))
    dtype = grab(r"records of (.+)")
    vendors = re.findall(r"^- (.+?) \([^)]*\)\s*$", text.split("## Section IV")[0].split("## Section III")[-1], re.M)
    controls = []
    for row in re.findall(r"^\| (CUEC-[A-Z0-9]+|CC[0-9.]+) \| (.+?) \| (.+?) \| (.+?) \|$", text, re.M):
        controls.append(Control(id=row[0], vendor=row[1], text=row[2], status=_norm_status(row[3])))
    return CustomerFile(id=cid, name=name, industry=industry, headcount=head, records_held=rec,
                        data_type=dtype, frameworks=fw, period_end=period,
                        opinion=opinion if opinion in ("unqualified", "qualified", "adverse") else "unknown",
                        vendors=vendors, controls=controls)


def parse_llm(cid: str, text: str) -> CustomerFile:
    import anthropic

    client = anthropic.Anthropic()
    resp = client.messages.parse(
        model=os.environ.get("CLAUDE_MODEL", "claude-opus-5-5"),
        max_tokens=16000,
        output_config={"effort": "low"},
        messages=[{
            "role": "user",
            "content": (
                "You read compliance reports for a cyber insurer. Extract this customer's file. "
                "vendors = every outside service the company relies on (subservice organisations or declared vendors), "
                "using the vendor name as written. controls = every control row with its result mapped to one of: "
                "'in place', 'exception', 'not in place', 'not tested'. Use only what the text says.\n\n"
                f"Customer id: {cid}\n\n<report>\n{text}\n</report>"
            ),
        }],
        output_format=CustomerFile,
    )
    if resp.stop_reason == "refusal" or resp.parsed_output is None:
        return parse_rules(cid, text)
    out = resp.parsed_output
    out.id = cid
    return out


def use_llm() -> bool:
    if os.environ.get("USE_LLM", "auto") == "0":
        return False
    return bool(os.environ.get("ANTHROPIC_API_KEY") or os.environ.get("ANTHROPIC_AUTH_TOKEN") or os.environ.get("USE_LLM") == "1")


def use_llm_everywhere() -> bool:
    """Claude for the seeded book and every duty check too (slow): only when USE_LLM=1."""
    return os.environ.get("USE_LLM", "auto") == "1"


_PARSED = {}  # (cid, text hash) -> record, so Reset demo doesn't re-read every file with Claude


def load_portfolio() -> dict:
    import hashlib
    from concurrent.futures import ThreadPoolExecutor
    mode = "llm" if use_llm_everywhere() else "rules"
    files = [(p.name.split("-")[0], p.read_text()) for p in sorted(REPORTS.glob("C*.md"))]

    def one(item):
        cid, text = item
        key = (cid, hashlib.md5(text.encode()).hexdigest(), mode)
        if key in _PARSED:
            return cid, _PARSED[key]
        try:
            rec = parse_llm(cid, text) if mode == "llm" else parse_rules(cid, text)
        except Exception as e:  # network or key problem: never break the demo
            print(f"[extract] {cid}: LLM failed ({type(e).__name__}), using rules")
            rec = parse_rules(cid, text)
        _PARSED[key] = rec.model_dump()
        return cid, _PARSED[key]

    with ThreadPoolExecutor(max_workers=10 if mode == "llm" else 1) as ex:
        out = dict(ex.map(one, files))
    from . import engine
    out.update(engine.generate_customers(len(out) + 1, int(os.environ.get("BOOK_SIZE", "300")) - len(out)))
    return {"mode": mode, "customers": out}


def accuracy(customers: dict) -> dict:
    """Score extraction against the hand-made answer key."""
    key = json.loads((DATA / "sample-soc2" / "answer-key.json").read_text())
    v_ok = v_all = c_ok = c_all = 0
    for t in key:
        if t["id"] not in customers:
            continue
        got = customers[t["id"]]
        gv = set(got.get("vendors", []))
        for v in t["subservice_orgs_listed"]:
            v_all += 1
            v_ok += v in gv
        gc = {c["id"]: c["status"] for c in got.get("controls", [])}
        for c in t["controls"]:
            c_all += 1
            want = _norm_status(c["status"])
            c_ok += gc.get(c["id"]) == want
    return {"vendors_found": f"{v_ok}/{v_all}", "control_results_correct": f"{c_ok}/{c_all}",
            "vendor_pct": round(100 * v_ok / max(v_all, 1)), "control_pct": round(100 * c_ok / max(c_all, 1))}
