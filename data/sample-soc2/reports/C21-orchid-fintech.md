# SAMPLE - synthetic SOC 2 Type II report extract

**Service organisation:** Orchid Fintech (Fintech, about 3200 staff)
**Review period ends:** 2026-06   **Auditor opinion:** qualified
**Other frameworks claimed:** CCPA, GDPR, VPAT / WCAG 2.2
**Data held:** about 250,000 records of bank and identity data

## Section III: subservice organisations
The service organisation uses the following subservice organisations (carve-out method):
- Amazon Web Services (Cloud hosting)
- Okta (Identity)
- Atlassian Cloud (Collaboration)
- Progress MOVEit Transfer (File transfer)
- CircleCI (CI/CD)
- Snowflake (Data warehouse)
- Salesloft (incl. Drift) (Sales engagement / chat)

## Section IV: complementary controls and test results
| Ref | Relates to | Control | Result |
|---|---|---|---|
| CUEC-AW1 | Amazon Web Services | Customer enables CloudTrail logging in all regions and reviews root account use. | in place, tested, no exceptions |
| CUEC-OK1 | Okta | Customer enforces phishing-resistant MFA for all administrators. | exception noted |
| CUEC-OK2 | Okta | Customer reviews admin sessions and support-access grants at least monthly. | in place, tested, no exceptions |
| CUEC-AT1 | Atlassian Cloud | Customer enforces SSO and removes leavers within 1 business day. | in place, tested, no exceptions |
| CUEC-MV1 | Progress MOVEit Transfer | Customer applies vendor critical patches within 72 hours. | in place, tested, no exceptions |
| CUEC-MV2 | Progress MOVEit Transfer | Customer does not expose the admin interface to the public internet. | in place, tested, no exceptions |
| CUEC-CC1 | CircleCI | Customer stores secrets in a vault, not in CI environment variables, and can rotate all secrets within 24 hours. | in place, tested, no exceptions |
| CUEC-SF1 | Snowflake | Customer enforces MFA on every user account, including service users. | in place, tested, no exceptions |
| CUEC-SF2 | Snowflake | Customer applies network policies so accounts can only be reached from approved IP ranges. | in place, tested, no exceptions |
| CUEC-SL1 | Salesloft (incl. Drift) | Customer limits the OAuth scopes granted to the Salesforce and Google integrations to the minimum needed. | not in place |
| CUEC-SL2 | Salesloft (incl. Drift) | Customer rotates integration tokens and API keys at least every 90 days and immediately after a vendor security notice. | exception noted |
| CUEC-SL3 | Salesloft (incl. Drift) | Customer monitors connected-app logins and data exports in its CRM and alerts on unusual volume. | not in place |

_Synthetic sample made for a hackathon demo. Not a real company or a real audit._