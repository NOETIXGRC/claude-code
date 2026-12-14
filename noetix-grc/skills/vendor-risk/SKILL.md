---
name: vendor-risk
description: Third-party and supply-chain risk management — vendor tiering, due-diligence questionnaires, SOC 2 report review and contract clauses. Use when onboarding, renewing or reviewing a vendor or SaaS provider.
---

# Vendor risk (Noetix GRC)

## Tiering
`grc_vendor_add` computes the tier from **criticality** (1–3: how badly an outage would hurt) plus **data access** (none, internal, confidential, restricted):

| Tier | Due diligence |
|---|---|
| 1 | Full assessment every year. Get the SOC 2 Type II or ISO 27001 certificate and Statement of Applicability, a pen test summary, BC/DR evidence, sub-processor list and a security review meeting. |
| 2 | A questionnaire every year (SIG Lite / CAIQ-lite) and the certification where one exists. |
| 3 | An onboarding check only: a basic security page and a DPA if any personal data is involved. |

## Reviewing a SOC 2 report
Check the report type (Type II is the one to rely on), the period (under 12 months old), scope (does it cover the service you use?), the opinion (qualified or not), exceptions in testing, and **complementary user entity controls (CUECs)**. CUECs are your responsibilities. Turn them into controls or risks.

## Contract clauses to require (tier 1–2)
Breach notification (72 hours at most), right to audit or to receive reports, data location and sub-processor approval, data return and deletion at exit, security obligations aligned to your policy, liability and insurance, and BC/DR commitments.

## Output
Record the vendor, list the evidence still outstanding, and raise a risk (`grc_risk_add`, category `third-party`) for any material gap, such as a tier 1 vendor with no independent assurance.
