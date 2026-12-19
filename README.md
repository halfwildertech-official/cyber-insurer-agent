# Cyber Insurer Agent

**Live dashboard:** https://court-companies-thomson-fair.trycloudflare.com  
**Customer portal:** https://court-companies-thomson-fair.trycloudflare.com/portal  
**Demo video (3 min):** https://halfwildertech-official.github.io/cyber-insurer-agent/media/demo.mp4  
**Full walkthrough (6 min):** https://halfwildertech-official.github.io/cyber-insurer-agent/media/demo-explained.mp4

## The problem
A cyber insurer covers hundreds of companies. Almost all of them run on the same outside software: logins, email, sales tools.
When one of those suppliers is hacked, many insured companies are hit on the same day, and the insurer usually finds out
only when the claims arrive.

A real example: in August 2025 attackers stole the keys that **Salesloft Drift** (a sales chatbot) used to connect to Salesforce,
and copied customer data from hundreds of companies without a single password.

## What the agent does
When a supplier is breached, the agent tells the insurer, within minutes:
1. **Who is exposed**: which insured companies use that supplier.
2. **Who is most at risk**: which of them skipped the security steps that supplier asks its customers to do
   (for Drift: limit what the connected app can reach, rotate its keys, watch its logins).
3. **What to do**: who to call first, what to ask them to fix, and proof once they have fixed it.

It ranks who to call. It does not predict who will be hacked.

## How it works
1. **Read customer files.** Each insured company uploads its security reports (SOC 2, ISO 27001 and others).
   The agent reads which suppliers the company relies on, which controls it has, and any audit exceptions.
2. **Watch for breaches.** Supplier news and the US government's list of actively exploited flaws (CISA KEV).
3. **Find exposure.** Each customer is matched to the breached supplier from three sources: its own files,
   Crustdata job posts that name the supplier, and anonymised warnings shared by other customers.
   *Likely* = the customer's own file or two sources agree. *Mentioned* = one source.
4. **Check the customer's side.** The supplier's customer duties are checked against each customer's evidence:
   done, failed, or not shown.
5. **Rank.** Exposure × duty gap × impact (how sensitive the data is, how many records). A failed duty makes a customer *Urgent*.
6. **Alert.** Urgent customers get a Slack alert at once (security head, CEO, CTO) with exactly what to fix.
   Weaker matches wait for an underwriter to approve.
7. **Close the loop.** Customers answer *Fixed* (with proof), *Not affected* or *Need help* from their portal.
   The row turns green on the insurer's side.
8. **Warn others.** When one customer reports a new attack, the agent removes their name and warns every customer with the same setup.
9. **Find new business.** Companies the insurer doesn't cover yet that use the supplier (from Crustdata) become leads, each approved by a person.

## Tested on the real Drift breach
Crustdata found 10 of the 14 publicly named Drift victims, and 6 of them named Salesloft in job posts before the hack.

## Run it
```
python -m pip install -r requirements.txt
python -m uvicorn server:app --port 8000
```
Insurer dashboard: http://localhost:8000 · Customer portal: http://localhost:8000/portal
