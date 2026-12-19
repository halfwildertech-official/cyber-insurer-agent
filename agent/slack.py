"""Slack red alert via an incoming webhook (set SLACK_WEBHOOK_URL). Buttons open the dashboard."""
import os

import requests


def build_alert(result: dict, base_url: str) -> dict:
    v = result["vendor"].split(" (")[0]
    urgent = [r for r in result["rows"] if r["band"] == "Urgent"]
    lines = "\n".join(
        f":red_circle: *{r['name']}* ({r['industry']}): {r['failed']} of {len(r['duties'])} {v} duties failed"
        f"{' · vendor not declared' if r['undeclared_vendor'] else ''}" for r in urgent[:5]) or "No urgent customers."
    return {
        "text": f"RED ALERT: {v} breach. {result['exposed']} insured customers exposed, {result['urgent']} urgent.",
        "blocks": [
            {"type": "header", "text": {"type": "plain_text", "text": f"🚨 {v} breach: {result['urgent']} urgent customers"}},
            {"type": "section", "text": {"type": "mrkdwn", "text":
                f"*{result['exposed']} of {result['book_size']}* insured customers depend on {v}. "
                f"These have not done their side of {v}'s security duties:\n{lines}"}},
            {"type": "context", "elements": [{"type": "mrkdwn", "text":
                "Approved by the underwriter · synthetic demo data · sources: customer files + Crustdata"}]},
            {"type": "actions", "elements": [
                {"type": "button", "style": "danger", "text": {"type": "plain_text", "text": "Open exposure report"},
                 "url": f"{base_url}/?vendor={v}"},
                {"type": "button", "text": {"type": "plain_text", "text": "Mark fixed / need help"},
                 "url": f"{base_url}/?vendor={v}#ack"}]},
        ],
    }


def send(payload: dict) -> dict:
    url = os.environ.get("SLACK_WEBHOOK_URL")
    if not url:
        return {"sent": False, "reason": "SLACK_WEBHOOK_URL not set (preview only)"}
    try:
        r = requests.post(url, json=payload, timeout=10)
        return {"sent": r.ok, "status": r.status_code, "body": r.text[:200]}
    except Exception as e:
        return {"sent": False, "reason": str(e)}


def customer_alert(a: dict, base_url: str) -> dict:
    v = a["vendor"].split(" (")[0]
    fix = "\n".join(f"• {f}" for f in a["fix"][:3]) or "• No open duties"
    return {"text": f"Action needed: {v} breach affects {a['name']}",
            "blocks": [
                {"type": "header", "text": {"type": "plain_text", "text": f"🚨 {v} breach: action needed at {a['name']}"}},
                {"type": "section", "text": {"type": "mrkdwn", "text":
                    f"*To:* {a['to']} of {a['name']}\n*Attack path:* {a['attack']}\n"
                    f"{a['failed']} of {a['duties']} of {v}'s customer duties are not done in your last SOC 2. Please do these now:\n{fix}"}},
                {"type": "actions", "elements": [
                    {"type": "button", "style": "primary", "text": {"type": "plain_text", "text": "Fixed (attach proof)"},
                     "url": f"{base_url}/portal?c={a['cid']}"},
                    {"type": "button", "text": {"type": "plain_text", "text": "Need help"}, "url": f"{base_url}/portal?c={a['cid']}"}]},
                {"type": "context", "elements": [{"type": "mrkdwn", "text": "Sent automatically by your insurer's agent · synthetic demo data"}]}]}


def underwriter_copy(res: dict, alerts: list, base_url: str) -> dict:
    v = res["vendor"].split(" (")[0]
    auto = [a for a in alerts if a["route"] == "auto"]
    rev = [a for a in alerts if a["route"] == "review"]
    lines = "\n".join(f"{'🔴' if a['band'] == 'Urgent' else '🟠'} *{a['name']}* · {a['label']} · {a['channel']} to {a['to']}"
                      for a in alerts[:8])
    return {"text": f"Copy: {v} breach, {len(alerts)} alerts",
            "blocks": [
                {"type": "header", "text": {"type": "plain_text", "text": f"Underwriter copy: {v} breach"}},
                {"type": "section", "text": {"type": "mrkdwn", "text":
                    f"{res['exposed']} of {res['book_size']} customers exposed. {len(auto)} alerts sent automatically, "
                    f"{len(rev)} need your review.\n{lines}"}},
                {"type": "actions", "elements": [
                    {"type": "button", "text": {"type": "plain_text", "text": "Book a call"}, "url": f"{base_url}/#incidents"},
                    {"type": "button", "text": {"type": "plain_text", "text": "Send correction"}, "url": f"{base_url}/#incidents"},
                    {"type": "button", "style": "primary", "text": {"type": "plain_text", "text": "Review waiting alerts"}, "url": f"{base_url}/#incidents"}]}]}
