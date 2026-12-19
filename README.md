# Cyber Insurer Agent

When a shared vendor is breached, an insurer finds out in minutes which insured customers depend on it,
which of them haven't done their side of that vendor's security duties, and what to ask them to fix.

## Demo video
[Watch the 3-minute demo](https://github.com/halfwildertech-official/cyber-insurer-agent/raw/main/media/demo.mp4)

## Run
```
python -m pip install -r requirements.txt
python -m uvicorn server:app --port 8000
```
Insurer dashboard: http://localhost:8000 · Customer portal: http://localhost:8000/portal

## How it works
1. **Intake**: customers upload their compliance files (SOC 2, ISO 27001, GDPR and others). The agent reads vendors, controls and exceptions.
2. **Breach signal**: a vendor breach is detected (news, CISA KEV, or typed in).
3. **Exposure**: each customer is matched to the vendor through their own files, Crustdata job posts and a shared, anonymised pool.
4. **Duty check**: the vendor's customer duties are checked against each exposed customer's evidence.
5. **Rank**: exposure × duty gap × impact. A failed duty makes a customer Urgent.
6. **Alert**: severe cases go to Slack at once; the rest wait for an underwriter.
7. **Response**: customers reply Fixed (with proof), Not affected or Need help. A shared warning goes to customers with the same setup.
8. **Leads**: Crustdata finds companies outside the book that use the vendor.

## Data
- Customer companies and their files are synthetic. No made-up audit results are attached to real companies.
- Vendors, breaches and Crustdata market data are real.
