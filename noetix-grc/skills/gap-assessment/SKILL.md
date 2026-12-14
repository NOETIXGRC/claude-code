---
name: gap-assessment
description: Assess an organisation against NIST CSF 2.0, ISO 27001:2022 Annex A, SOC 2, CIS Controls v8, the ASD Essential Eight, NIS2, DORA or PCI DSS v4.0, record control status with evidence, and build a remediation roadmap. Use for readiness assessments, audit prep, or "how compliant are we".
---

# Gap assessment (Noetix GRC)

## Choosing a framework
- **nist-csf-2**: best first baseline for any organisation; outcome-based; 22 categories.
- **cis-v8**: prescriptive technical hardening; 18 controls.
- **essential-eight**: ASD's eight mitigation strategies; expected for Australian government suppliers.
- **iso-27001-2022**: certifiable ISMS; 93 Annex A controls. A Statement of Applicability is needed.
- **soc2**: attestation US customers ask for; 33 Common Criteria.
- **nis2**: EU NIS2 Directive for essential and important entities. Covers Art. 20 governance, the Art. 21(2)(a)–(j) risk-management measures and Art. 23 reporting. National transposition laws differ, so check the member state's law.
- **dora**: EU Digital Operational Resilience Act for financial entities. Covers ICT risk management, incident reporting, resilience testing and ICT third-party risk. The RTS/ITS add detail, so confirm the current versions.
- **pci-dss-4**: PCI DSS v4.0 for anyone storing, processing or transmitting cardholder data. Covers the 12 principal requirements. Scope reduction (segmentation, tokenisation) comes first.

## Procedure
1. `grc_gap_assessment` shows the current state.
2. Work domain by domain (`grc_get_controls` with `domain`). For each control:
   - Look for evidence in the repo: `.github/workflows`, IaC (Terraform, CloudFormation, Bicep), Dockerfiles, auth/session code, dependency scanning (Dependabot, Renovate, Snyk), logging config, backup scripts, `SECURITY.md`, policies.
   - Ask the user short grouped questions for anything not visible in the repo (HR screening, physical security, the board).
   - Status: `implemented` (designed and operating, with evidence), `partial` (exists but incomplete or not evidenced), `not_started`, or `not_applicable` (with a justification in notes, as auditors will ask for it).
   - Record with `grc_control_set_status`, with an evidence reference as a path, URL or document name.
3. Once implemented, use `grc_crosswalk` to point out where the same evidence likely supports other frameworks. Tell the user the crosswalk is indicative.
4. Roadmap: order the gaps by (risk reduced ÷ effort). Use **30 days** for quick wins (MFA everywhere, backups tested, patch SLAs, admin separation), **60 days** for process (incident response plan, vendor reviews, access reviews), and **90+ days** for programme work (SIEM, SDLC, ISMS certification).

5. Turn roadmap items into actions with `grc_action_add` (`source_type: control`, `source_id`: `framework:id`), with an owner and a due date for each.

Never mark a control implemented without evidence.
