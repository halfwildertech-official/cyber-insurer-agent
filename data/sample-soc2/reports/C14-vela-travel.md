# SAMPLE - synthetic SOC 2 Type II report extract

**Service organisation:** Vela Travel (Travel, about 1600 staff)
**Review period ends:** 2026-03   **Auditor opinion:** unqualified
**Other frameworks claimed:** CCPA, HIPAA, ISO 27001
**Data held:** about 85,000 records of traveller passports and PII

## Section III: subservice organisations
The service organisation uses the following subservice organisations (carve-out method):
- Amazon Web Services (Cloud hosting)
- Okta (Identity)
- Atlassian Cloud (Collaboration)
- ADP (Payroll)
- CircleCI (CI/CD)

## Section IV: complementary controls and test results
| Ref | Relates to | Control | Result |
|---|---|---|---|
| CUEC-AW1 | Amazon Web Services | Customer enables CloudTrail logging in all regions and reviews root account use. | in place, tested, no exceptions |
| CUEC-OK1 | Okta | Customer enforces phishing-resistant MFA for all administrators. | in place, tested, no exceptions |
| CUEC-OK2 | Okta | Customer reviews admin sessions and support-access grants at least monthly. | in place, tested, no exceptions |
| CUEC-AT1 | Atlassian Cloud | Customer enforces SSO and removes leavers within 1 business day. | in place, tested, no exceptions |
| CUEC-AD1 | ADP | Customer removes payroll access for leavers within 1 business day. | in place, tested, no exceptions |
| CUEC-AD2 | ADP | Customer requires MFA for all payroll administrators. | in place, tested, no exceptions |
| CUEC-CC1 | CircleCI | Customer stores secrets in a vault, not in CI environment variables, and can rotate all secrets within 24 hours. | in place, tested, no exceptions |
| CC6.1 | (general) | Integration tokens for third-party sales tools are stored in shared spreadsheets. | exception noted |
| CC6.3 | (general) | Any sales user can approve new connected-app access in the CRM. | exception noted |

_Not in the report. Found outside it: job posts mention Salesloft, Drift and Salesforce for the sales team (simulated)_

_Synthetic sample made for a hackathon demo. Not a real company or a real audit._