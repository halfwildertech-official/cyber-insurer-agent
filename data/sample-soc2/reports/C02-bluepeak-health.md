# SAMPLE - synthetic SOC 2 Type II report extract

**Service organisation:** Bluepeak Health (Healthcare, about 260 staff)
**Review period ends:** 2026-06   **Auditor opinion:** unqualified
**Other frameworks claimed:** VPAT / WCAG 2.2, HIPAA
**Data held:** about 20,000 records of patient health records

## Section III: subservice organisations
The service organisation uses the following subservice organisations (carve-out method):
- Amazon Web Services (Cloud hosting)
- Okta (Identity)
- Atlassian Cloud (Collaboration)
- Snowflake (Data warehouse)

## Section IV: complementary controls and test results
| Ref | Relates to | Control | Result |
|---|---|---|---|
| CUEC-AW1 | Amazon Web Services | Customer enables CloudTrail logging in all regions and reviews root account use. | in place, tested, no exceptions |
| CUEC-OK1 | Okta | Customer enforces phishing-resistant MFA for all administrators. | exception noted |
| CUEC-OK2 | Okta | Customer reviews admin sessions and support-access grants at least monthly. | exception noted |
| CUEC-AT1 | Atlassian Cloud | Customer enforces SSO and removes leavers within 1 business day. | in place, tested, no exceptions |
| CUEC-SF1 | Snowflake | Customer enforces MFA on every user account, including service users. | in place, tested, no exceptions |
| CUEC-SF2 | Snowflake | Customer applies network policies so accounts can only be reached from approved IP ranges. | in place, tested, no exceptions |

_Synthetic sample made for a hackathon demo. Not a real company or a real audit._