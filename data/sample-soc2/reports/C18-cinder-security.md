# SAMPLE - synthetic SOC 2 Type II report extract

**Service organisation:** Cinder Security (Security software, about 260 staff)
**Review period ends:** 2025-11   **Auditor opinion:** unqualified
**Other frameworks claimed:** HIPAA, ISO 27001, PDPL (Saudi)
**Data held:** about 85,000 records of customer security logs

## Section III: subservice organisations
The service organisation uses the following subservice organisations (carve-out method):
- Amazon Web Services (Cloud hosting)
- Okta (Identity)
- Atlassian Cloud (Collaboration)
- CircleCI (CI/CD)
- Progress MOVEit Transfer (File transfer)
- ADP (Payroll)

## Section IV: complementary controls and test results
| Ref | Relates to | Control | Result |
|---|---|---|---|
| CUEC-AW1 | Amazon Web Services | Customer enables CloudTrail logging in all regions and reviews root account use. | in place, tested, no exceptions |
| CUEC-OK1 | Okta | Customer enforces phishing-resistant MFA for all administrators. | in place, tested, no exceptions |
| CUEC-OK2 | Okta | Customer reviews admin sessions and support-access grants at least monthly. | in place, tested, no exceptions |
| CUEC-AT1 | Atlassian Cloud | Customer enforces SSO and removes leavers within 1 business day. | in place, tested, no exceptions |
| CUEC-CC1 | CircleCI | Customer stores secrets in a vault, not in CI environment variables, and can rotate all secrets within 24 hours. | in place, tested, no exceptions |
| CUEC-MV1 | Progress MOVEit Transfer | Customer applies vendor critical patches within 72 hours. | in place, tested, no exceptions |
| CUEC-MV2 | Progress MOVEit Transfer | Customer does not expose the admin interface to the public internet. | in place, tested, no exceptions |
| CUEC-AD1 | ADP | Customer removes payroll access for leavers within 1 business day. | in place, tested, no exceptions |
| CUEC-AD2 | ADP | Customer requires MFA for all payroll administrators. | in place, tested, no exceptions |

_Synthetic sample made for a hackathon demo. Not a real company or a real audit._