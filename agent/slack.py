"""Slack messages via an incoming webhook (SLACK_WEBHOOK_URL). One summary per incident for the underwriter,
one alert per severe customer, and short updates when a customer replies or a shared warning goes out.
Buttons are links to the agent's /act/... endpoints, which do the action and then open the right page."""
import os
from urllib.parse import quote

import requests

FOOT = "Cyber Insurer Agent · sample customers are synthetic; the vendor and the breach are real"


def send(payload: dict) -> dict:
    url = os.environ.get("SLACK_WEBHOOK_URL")
    if not url:
        return {"sent": False, "reason": "SLACK_WEBHOOK_URL not set (preview only)"}
    try:
        r = requests.post(url, json=payload, timeout=10)
        return {"sent": r.ok, "status": r.status_code, "body": r.text[:200]}
    except Exception as e:
        return {"sent": False, "reason": str(e)}


def _v(vendor):
    return vendor.split(" (")[0]


def _btn(text, url, style=None):
    b = {"type": "button", "text": {"type": "plain_text", "text": text}, "url": url}
    if style:
        b["style"] = style
    return b


def _ctx(text):
    return {"type": "context", "elements": [{"type": "mrkdwn", "text": text}]}


def incident_summary(res: dict, alerts: list, base: str) -> dict:
    """Underwriter channel: one message per breach."""
    v = _v(res["vendor"])
    severe = [a for a in alerts if a.get("severe")]
    email = [a for a in alerts if a["route"] == "auto" and not a.get("severe")]
    wait = [a for a in alerts if a["route"] == "review"]
    rows = {r["cid"]: r for r in res["rows"]}
    lines = "\n".join(
        f"• <{base}/#exposed?c={a['cid']}|{a['name']}> · {a['failed']} of {a['duties']} duties failed · score {rows[a['cid']]['score']}"
        for a in severe[:6]) or "None"
    sig = res.get("signal") or {}
    actions = [_btn("Open incident", f"{base}/#exposed", "primary")]
    if wait:
        actions += [_btn(f"Review {len(wait)} waiting", f"{base}/#exposed?tab=wait"),
                    _btn(f"Approve all {len(wait)}", f"{base}/act/approve-all")]
    return {"text": f"{v} breach: {res['exposed']} customers exposed, {len(severe)} severe alerted automatically",
            "blocks": [
                {"type": "header", "text": {"type": "plain_text", "text": f"🚨 {v} breach · {res['exposed']} of {res['book_size']} customers exposed"}},
                {"type": "section", "fields": [
                    {"type": "mrkdwn", "text": f"*Attack path*\n{res.get('attack') or 'Not stated'}"},
                    {"type": "mrkdwn", "text": f"*Detected*\n{sig.get('source', 'agent')} · {sig.get('t', '')}"},
                    {"type": "mrkdwn", "text": f"*Severe, alerted automatically*\n{len(severe)} on Slack" + (f" · {len(email)} by email" if email else "")},
                    {"type": "mrkdwn", "text": f"*Waiting for you*\n{len(wait)} single-source matches"}]},
                {"type": "section", "text": {"type": "mrkdwn", "text": f"*Severe customers*\n{lines}"}},
                {"type": "actions", "elements": actions},
                _ctx(FOOT)]}


def customer_alert(a: dict, base: str) -> dict:
    """What the customer's CISO, CEO and CTO receive."""
    v = _v(a["vendor"])
    happened = (a.get("explain") or {}).get("happened") or a.get("attack", "")
    fix = "\n".join(f"{i}. {f}" for i, f in enumerate(a["fix"][:3], 1)) or "No open duties."
    who = "Approved by your underwriter" if a.get("approved_by") else ("Severe: sent automatically" if a.get("severe") else "Sent automatically")
    act = lambda s: f"{base}/act/ack?cid={a['cid']}&status={quote(s)}"
    return {"text": f"Action needed at {a['name']}: {v} breach",
            "blocks": [
                {"type": "header", "text": {"type": "plain_text", "text": f"Action needed: {v} breach"}},
                {"type": "section", "text": {"type": "mrkdwn", "text": f"*{a['name']}* · to CISO, CEO, CTO\n{happened}"}},
                {"type": "section", "text": {"type": "mrkdwn", "text":
                    f"*Your last SOC 2 shows {a['failed']} of {a['duties']} {v} customer duties not done. Please do these now:*\n{fix}"}},
                {"type": "actions", "elements": [
                    _btn("Fixed: upload proof", f"{base}/portal?c={a['cid']}", "primary"),
                    _btn("Not affected", act("not affected")),
                    _btn("Need help", act("need help"))]},
                _ctx(f"{who} by your insurer · {FOOT}")]}


def customer_reply(r: dict, base: str) -> dict:
    ack = r["ack"]
    icon = {"fixed": "✅", "not affected": "☑️", "need help": "🆘"}.get(ack["status"], "•")
    text = f"{icon} *{r['name']}* replied *{ack['status']}*" + (f" with proof ({ack['proof']})" if ack.get("proof") else "")
    els = [_btn("Open customer", f"{base}/#exposed?c={r['cid']}")]
    if ack["status"] == "need help":
        els.insert(0, _btn("Book a call", f"{base}/act/call?cid={r['cid']}", "primary"))
    return {"text": text.replace("*", ""), "blocks": [{"type": "section", "text": {"type": "mrkdwn", "text": text}},
                                                      {"type": "actions", "elements": els}]}


def warning_sent(w: dict, base: str) -> dict:
    text = f"🛡️ Shared warning sent to *{len(w['matched'])}* customers with the same setup: _{w['title']}_. Reporter kept anonymous."
    return {"text": text.replace("*", "").replace("_", ""),
            "blocks": [{"type": "section", "text": {"type": "mrkdwn", "text": text}},
                       {"type": "actions", "elements": [_btn("Open", f"{base}/#exposed")]},
                       _ctx("Synthetic sample report")]}


def batch_approved(alerts: list, base: str) -> dict:
    """One message when the underwriter approves many lower-risk alerts at once (each customer gets its own copy)."""
    names = ", ".join(a["name"] for a in alerts[:10]) + (f" and {len(alerts) - 10} more" if len(alerts) > 10 else "")
    text = f"✅ Underwriter approved *{len(alerts)}* lower-risk alerts. Each customer now has its alert: {names}."
    return {"text": text.replace("*", ""), "blocks": [{"type": "section", "text": {"type": "mrkdwn", "text": text}},
                                                      {"type": "actions", "elements": [_btn("Open incident", f"{base}/#exposed")]}]}
