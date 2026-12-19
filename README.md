# Cyber insurer agent (ContextCon Build, 19 Dec 2026)

When a vendor is breached, an insurer finds out in minutes which insured customers depend on it,
**which of them haven't done their side of that vendor's security duties**, and what to ask them to fix.

Built on the day (all code written after 11:00 AM, 19 Dec 2026).

## Run
```
python -m pip install -r requirements.txt
python -m uvicorn server:app --port 8000
# open http://localhost:8000  ->  click "Salesloft Drift"
```
Optional (see `.env.example`): `ANTHROPIC_API_KEY` or `ant auth login` plus `USE_LLM=1` lets Claude read the files and run the duty check;
`CRUSTDATA_API_KEY` for live lookups; `SLACK_WEBHOOK_URL` for the real red alert.

## How it works
1. **Read files**: `agent/extract.py` turns each customer's compliance pack into vendors, controls and results. Claude (structured output) or an offline parser. Scored against `data/sample-soc2/answer-key.json`.
2. **Vendor map**: the customer's own file (SOC 2 Section III) plus public signals (Crustdata job posts and tech data).
3. **Trigger**: a vendor name (manual, CISA KEV, news, ransomware.live).
4. **Duty check**: the breached vendor's customer duties (`vendor-duties.json`) matched to each exposed customer's evidence: done, failed, or not evidenced.
5. **Rank**: exposure (Likely/Mentioned) × duty gap × impact (data sensitivity × records). Urgent = a duty failed. CVSS/EPSS/KEV only for breaches with a CVE.
6. **Deliver**: Slack red alert after underwriter approval, dashboard, and customer reply buttons (Fixed / Not affected / Need help).
7. **Outside the book**: real Crustdata list of companies naming the vendor in job posts, with outreach drafts that a person approves.

## Data honesty
- Customer files are **synthetic** (fictional companies). We never attach made-up audit results to real companies.
- `data/crustdata_cache.json` is **real** Crustdata data (job posts naming Salesloft, 1 Dec 2024 to 25 Aug 2025). Cloudflare, CyberArk and Dynatrace from that list were later publicly named as Drift victims.
- `data/public_signals.json` is simulated for the synthetic customers and labelled as such.

## Reused open source
FastAPI, Uvicorn, Requests, Pydantic, Anthropic Python SDK. Public feeds: CISA KEV (GitHub mirror fallback), FIRST EPSS, NVD, ransomware.live.

## Intake and live process view (v2)
- Intake page: a customer submits their compliance pack (PDF, Markdown, text or zip). The agent runs 7 visible steps:
  receive, extract text, identify documents (SOC 2, ISO 27001, GDPR, CCPA, PDPL, VPAT, HIPAA, PCI), read vendors and controls,
  map vendors to the duty library, check open incidents, add to book.
- Breach signal: 8 visible steps from signal to a drafted Slack alert waiting for approval.
- Demo: one sample customer (C21 Orchid Fintech, set with DEMO_HOLDOUT) is held back. Run "Salesloft Drift", then submit the
  sample pack: Orchid joins the open incident as Urgent and the alert updates.
- Design system: static/app.css tokens at the top; all components use them.

## v4 (judge-ready)
- Insurer dashboard: `/` (Live run with 4 lanes, Exposed customers, Agent runs, CRM leads, Book, Audit trail).
- Customer portal: `/portal` (company switcher incl. "New company", Refresh button, alerts with proof upload, shared warnings).
- Works beyond the script: 16 vendors in the duty library; any vendor declared in a customer file is matched; unknown vendors give "no false alarm".
- Optional: `HUBSPOT_TOKEN` pushes approved leads to HubSpot; `SLACK_WEBHOOK_URL` sends real Slack alerts; `ANTHROPIC_API_KEY` + `USE_LLM=1` lets Claude read any SOC 2 PDF.
