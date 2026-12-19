# SAMPLE - synthetic SOC 2 Type II report extract

**Service organisation:** Wren Marketing Cloud (Marketing software, about 80 staff)
**Review period ends:** 2026-03   **Auditor opinion:** unqualified
**Other frameworks claimed:** CCPA, GDPR
**Data held:** about 4,000,000 records of customer contact lists

## Section III: subservice organisations
The service organisation uses the following subservice organisations (carve-out method):
- Amazon Web Services (Cloud hosting)
- Okta (Identity)
- Atlassian Cloud (Collaboration)
- Progress MOVEit Transfer (File transfer)
- Salesloft (incl. Drift) (Sales engagement / chat)

## Section IV: complementary controls and test results
| Ref | Relates to | Control | Result |
|---|---|---|---|
| CUEC-AW1 | Amazon Web Services | Customer enables CloudTrail logging in all regions and reviews root account use. | in place, tested, no exceptions |
| CUEC-OK1 | Okta | Customer enforces phishing-resistant MFA for all administrators. | exception noted |
| CUEC-OK2 | Okta | Customer reviews admin sessions and support-access grants at least monthly. | in place, tested, no exceptions |
| CUEC-AT1 | Atlassian Cloud | Customer enforces SSO and removes leavers within 1 business day. | exception noted |
| CUEC-MV1 | Progress MOVEit Transfer | Customer applies vendor critical patches within 72 hours. | in place, tested, no exceptions |
| CUEC-MV2 | Progress MOVEit Transfer | Customer does not expose the admin interface to the public internet. | in place, tested, no exceptions |
| CUEC-SL1 | Salesloft (incl. Drift) | Customer limits the OAuth scopes granted to the Salesforce and Google integrations to the minimum needed. | in place, tested, no exceptions |
| CUEC-SL2 | Salesloft (incl. Drift) | Customer rotates integration tokens and API keys at least every 90 days and immediately after a vendor security notice. | in place, tested, no exceptions |
| CUEC-SL3 | Salesloft (incl. Drift) | Customer monitors connected-app logins and data exports in its CRM and alerts on unusual volume. | in place, tested, no exceptions |

_Synthetic sample made for a hackathon demo. Not a real company or a real audit._