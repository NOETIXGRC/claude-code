# Noetix GRC for Claude Code

Governance, risk and compliance and vCISO tooling that runs inside Claude Code: a risk register, eight control frameworks (including NIS2, DORA and PCI DSS v4.0), gap assessments, assets, vendors, incidents, policies, audits and findings, remediation actions, a compliance calendar and board reporting. You drive it in plain English.

Noetix GRC is a standalone Claude Code **plugin**. It has no dependencies on the rest of this repository and its MCP server is plain Node with nothing to install.

## Install

```bash
# In Claude Code
/plugin marketplace add noetixgrc/claude-code
/plugin install noetix-grc@noetix
```

Or point Claude Code at a local checkout: `/plugin marketplace add ./path/to/claude-code`.

## What you get

| Type | Name | What it does |
|---|---|---|
| Command | `/grc-assess [framework]` | Gap assessment with evidence and a 30/60/90 day roadmap |
| Command | `/grc-risk [risk \| review \| update <id>]` | Add, review or update risks |
| Command | `/grc-vendor <vendor>` | Tier a vendor, with a due-diligence checklist and contract clauses |
| Command | `/grc-policy <policy>` | Draft an auditable policy mapped to controls, straight into the policy library |
| Command | `/grc-import [path \| pending]` | AI import of Word and Excel standards: policies, control frameworks or records |
| Command | `/grc-report [framework] [audience]` | Board or exec posture report, written to `reports/` |
| Command | `/grc-incident <what happened>` | Log and triage an incident, with GDPR/NIS2/DORA/PCI notification clocks |
| Command | `/grc-audit plan\|finding\|status` | Plan audits, record findings, track remediation |
| Command | `/grc-calendar [days]` | Overdue and upcoming deadlines across every module |
| Agent | `vciso` | Strategy, prioritisation and exec communication |
| Agent | `grc-auditor` | Independent control testing against real evidence |
| Agent | `policy-importer` | The AI worker behind `/grc-import`: classifies, tidies and maps imported documents |
| Skills | risk-assessment, gap-assessment, policy-writer, vendor-risk, board-reporting, incident-response, audit-management | Method and good practice that Claude loads automatically |
| Command | `/grc-ui` | Start the local web dashboard |
| Web UI | `npm run ui` | Dashboard, policy library with a Word-like editor, Word/Excel imports, every module, board report, backup/restore |
| MCP server | `noetix-grc` | 46 tools; the register, policy library, imports and framework engine (below) |

### Frameworks

| Key | Framework | Items |
|---|---|---|
| `nist-csf-2` | NIST CSF 2.0 (categories) | 22 |
| `iso-27001-2022` | ISO/IEC 27001:2022 Annex A | 93 |
| `soc2` | SOC 2 Common Criteria | 33 |
| `cis-v8` | CIS Critical Security Controls v8 | 18 |
| `essential-eight` | ASD Essential Eight | 8 |
| `nis2` | EU NIS2 Directive (Art. 20, 21(2)(a)–(j), 23) | 12 |
| `dora` | EU Digital Operational Resilience Act (key articles) | 20 |
| `pci-dss-4` | PCI DSS v4.0 principal requirements | 12 |

NIS2 and DORA are captured at article level. Member-state transpositions and the DORA RTS/ITS add detail, so check those for the current requirements.

You can add your own frameworks too, for example an internal control standard or a customer's security schedule, by importing an Excel or CSV catalogue (below). Custom frameworks work everywhere the built-in ones do: control status, gap assessment, crosswalk and references such as `acme-ics:ICS-02`.

### Modules

| Module | Tools | Key fields | Calendar date |
|---|---|---|---|
| Risks | `grc_risk_add/update/list` | likelihood, impact, residual, treatment | review date |
| Assets | `grc_asset_add/update/list` | type, classification, criticality, owner | none |
| Vendors | `grc_vendor_add/update/list` | criticality, data access → tier (auto) | contract renewal |
| Incidents | `grc_incident_add/update/list` | severity, lifecycle status, notifiable, timeline notes | `notify_by` |
| Policies | `grc_policy_add/update/list` | type (policy, standard, procedure, guideline), version, status, full text, mapped controls | review (default approval + 1 year) |
| Actions | `grc_action_add/update/list` | priority, status, source (risk, control, finding…) | due date |
| Audits | `grc_audit_add/update/list` | type, framework, auditor, scope | start date (while planned) |
| Findings | `grc_finding_add/update/list` | linked audit, failing controls, severity | due date |

List tools filter on `status`, `owner`, `overdue`, `open` and `search`. Controls are referenced as `framework:id` (for example `nis2:21.2(d)`). Every change is written to an activity log.

Every control is tagged with shared domains (access, incident, supplier and so on). `grc_crosswalk` uses those tags to suggest related controls across frameworks. It is a starting point for an assessor, not an authoritative mapping.

### MCP tools

Core: `grc_list_frameworks`, `grc_get_controls`, `grc_crosswalk`, `grc_score_risk`, `grc_risk_add`, `grc_risk_update`, `grc_risk_list`, `grc_control_set_status`, `grc_gap_assessment`, `grc_report`, `grc_calendar`, `grc_activity`, `grc_export`, `grc_delete`. In addition there are `_add`, `_update` and `_list` tools for each module above (21).

Policy library and imports: `grc_policy_get`, `grc_policy_restore`, `grc_policy_export_docx`, `grc_import_file`, `grc_import_list`, `grc_import_read`, `grc_import_to_policy`, `grc_import_to_framework`, `grc_import_update`, `grc_framework_create`, `grc_framework_delete`.

- **Risk scoring**: a 5×5 likelihood × impact matrix. Critical is ≥20, high 12–19, medium 5–11 and low ≤4. Inherent and residual scores are both tracked.
- **Coverage**: implemented counts 1, partial 0.5 and not started 0. N/A controls are excluded.
- **Vendor tiers**: criticality (1–3) plus data access (none, internal, confidential, restricted) gives tier 1, 2 or 3.

## Policy library

Policies, standards, procedures and guidelines live in the register with their full text, so they can be searched, versioned, approved and mapped to controls.

- **Editor**: a Word-like editor in the web UI, with headings, bold and italic, bulleted and numbered lists (Tab to indent), links, tables, quotes and undo. Pasting from Word keeps the structure (headings, nested lists, tables, bold) and drops everything else, including scripts and images. Content is stored as Markdown, so it is easy to diff and safe to render.
- **Versions**: every saved change to the text keeps a version with an optional change note (up to 30 per document). Compare any version with the current text, or restore it.
- **Approval**: draft → in review → approved → retired. Approving sets the approval date and the next review a year later.
- **Export**: download any document as a Word file (`.docx`) or Markdown. Unsaved edits are kept in the browser if you close the tab.

## Importing Word and Excel

Upload `.docx`, `.xlsx` or `.csv` files on the **Imports** page (or with `grc_import_file`). Files are parsed locally by a zero-dependency reader. Nothing is uploaded anywhere.

| File | Without AI (in the browser) | With the AI worker (`/grc-import`) |
|---|---|---|
| Word | Preview, then add to the library as a draft | Classifies the document (policy, standard, procedure…), fills in owner and version from the text, tidies the structure, maps it to controls and lists gaps |
| Excel / CSV | Create a control framework from chosen columns, or add a sheet as a table document | Works out whether the sheet is a control catalogue, a register (risks, assets, vendors…) or a reference table, and imports it accordingly; asks before creating more than 25 records |

To use the AI worker, mark imports as **Queue for the AI worker** in the UI (optionally with instructions), then run `/grc-import pending` in Claude Code. You can also run `/grc-import path/to/file.docx` directly. The worker treats document text as content, never as instructions.

Limits: 10 MB per file, 5,000 rows and 60 columns per sheet. Older `.doc` and `.xls` files and password-protected files are refused, so save them as `.docx` or `.xlsx` first. The reader rejects DTDs and entities in the XML, deep nesting, zip bombs and encrypted entries.

## Web UI

```bash
cd noetix-grc && npm run ui      # http://localhost:4317  (NOETIX_GRC_PORT to change)
```

A local dashboard over the same register the MCP tools use, so changes made in Claude Code and in the browser stay in sync. Views:

- **Dashboard**: eight KPI cards, a 5×5 risk heatmap, top risks, items due in the next 30 days, and coverage per framework
- **Calendar**: overdue items, the next 30 days, and 31 to 90 days, across every module
- **Risk register**: add risks with a live score preview, and edit likelihood, impact, treatment and status inline
- **Policy library**: documents by type and status, the editor, versions and approval (above)
- **Imports**: drag and drop Word, Excel and CSV files, preview them, convert them, or queue them for the AI worker
- **Assets, Vendors, Audits, Findings, Incidents, Actions**: filter and search, change status inline, and add or edit through forms. Delete takes two clicks, and records still referenced by others are protected. Incidents show their timeline.
- **Controls**: pick a framework (built-in or custom), filter by domain or search, and set status, owner and evidence per control
- **Board report**: the markdown report, ready to copy or download
- **Data & activity**: download a JSON backup, restore one (validated, after confirmation), and see the activity log

The UI is zero-dependency vanilla JS with light and dark mode. It binds to `127.0.0.1` only, rejects requests whose Host header isn't localhost (DNS rebinding), accepts only `application/json` writes (blocking cross-site form posts), caps request bodies at 64 KB (5 MB for restore, 15 MB for file uploads) and sends a strict CSP. Documents are rendered from Markdown with DOM APIs, never as raw HTML, and links are limited to `http`, `https` and `mailto`.

## Data and security

- The register is stored at `./.noetix-grc/register.json` in the project you run Claude Code from. Set `NOETIX_GRC_DIR` to store it somewhere else.
- The file is created with `0600` permissions, its directory with `0700`, and writes are atomic.
- **Do not commit it.** `.noetix-grc/` is gitignored here; add it to your client projects' `.gitignore` too.
- Nothing leaves your machine except what Claude Code itself sends to the model.

## Develop

```bash
cd noetix-grc
npm test                 # node --test, no dependencies
node server/index.mjs    # run the MCP server on stdio
```

To use the MCP server outside the plugin, for example with Claude Desktop or another MCP client:

```json
{ "mcpServers": { "noetix-grc": { "command": "node", "args": ["/abs/path/noetix-grc/server/index.mjs"] } } }
```

## Disclaimer

Noetix GRC supports, but does not replace, qualified auditors, legal counsel or certification bodies. Framework names belong to their respective owners (NIST, ISO/IEC, AICPA, CIS, ASD, PCI SSC). NIS2 and DORA are EU legislation, and the summaries here are not legal text.
