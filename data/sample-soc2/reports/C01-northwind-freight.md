# SAMPLE - synthetic SOC 2 Type II report extract

**Service organisation:** Northwind Freight (Logistics, about 260 staff)
**Review period ends:** 2026-06   **Auditor opinion:** unqualified
**Other frameworks claimed:** VPAT / WCAG 2.2, PDPL (Saudi)
**Data held:** about 4,000,000 records of customer PII

## Section III: subservice organisations
The service organisation uses the following subservice organisations (carve-out method):
- Amazon Web Services (Cloud hosting)
- Okta (Identity)
- Atlassian Cloud (Collaboration)
- CircleCI (CI/CD)
- Snowflake (Data warehouse)

## Section IV: complementary controls and test results
| Ref | Relates to | Control | Result |
|---|---|---|---|
| CUEC-AW1 | Amazon Web Services | Customer enables CloudTrail logging in all regions and reviews root account use. | in place, tested, no exceptions |
| CUEC-OK1 | Okta | Customer enforces phishing-resistant MFA for all administrators. | in place, tested, no exceptions |
| CUEC-OK2 | Okta | Customer reviews admin sessions and support-access grants at least monthly. | in place, tested, no exceptions |
| CUEC-AT1 | Atlassian Cloud | Customer enforces SSO and removes leavers within 1 business day. | in place, tested, no exceptions |
| CUEC-CC1 | CircleCI | Customer stores secrets in a vault, not in CI environment variables, and can rotate all secrets within 24 hours. | in place, tested, no exceptions |
| CUEC-SF1 | Snowflake | Customer enforces MFA on every user account, including service users. | exception noted |
| CUEC-SF2 | Snowflake | Customer applies network policies so accounts can only be reached from approved IP ranges. | in place, tested, no exceptions |

_Not in the report. Found outside it: Job posts mention Salesloft for the SDR team (simulated)_

_Synthetic sample made for a hackathon demo. Not a real company or a real audit._