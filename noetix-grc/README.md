# Noetix GRC for Claude Code

Governance, risk and compliance and vCISO tooling that runs inside Claude Code: a risk register, five control frameworks, gap assessments, vendor risk, policy drafting and board reporting. You drive it in plain English.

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
| Command | `/grc-policy <policy>` | Auditable policy mapped to controls, written to `policies/` |
| Command | `/grc-report [framework] [audience]` | Board or exec posture report, written to `reports/` |
| Agent | `vciso` | Strategy, prioritisation and exec communication |
| Agent | `grc-auditor` | Independent control testing against real evidence |
| Skills | risk-assessment, gap-assessment, policy-writer, vendor-risk, board-reporting | Method and good practice that Claude loads automatically |
| Command | `/grc-ui` | Start the local web dashboard |
| Web UI | `npm run ui` | Dashboard, risk register, controls, vendors, board report |
| MCP server | `noetix-grc` | 12 tools; the register and framework engine (below) |

### Frameworks

| Key | Framework | Items |
|---|---|---|
| `nist-csf-2` | NIST CSF 2.0 (categories) | 22 |
| `iso-27001-2022` | ISO/IEC 27001:2022 Annex A | 93 |
| `soc2` | SOC 2 Common Criteria | 33 |
| `cis-v8` | CIS Critical Security Controls v8 | 18 |
| `essential-eight` | ASD Essential Eight | 8 |

Every control is tagged with shared domains (access, incident, supplier and so on). `grc_crosswalk` uses those tags to suggest related controls across frameworks. It is a starting point for an assessor, not an authoritative mapping.

### MCP tools

`grc_list_frameworks`, `grc_get_controls`, `grc_crosswalk`, `grc_score_risk`, `grc_risk_add`, `grc_risk_update`, `grc_risk_list`, `grc_control_set_status`, `grc_gap_assessment`, `grc_vendor_add`, `grc_vendor_list`, `grc_report`

- **Risk scoring**: a 5×5 likelihood × impact matrix. Critical is ≥20, high 12–19, medium 5–11 and low ≤4. Inherent and residual scores are both tracked.
- **Coverage**: implemented counts 1, partial 0.5 and not started 0. N/A controls are excluded.
- **Vendor tiers**: criticality (1–3) plus data access (none, internal, confidential, restricted) gives tier 1, 2 or 3.

## Web UI

```bash
cd noetix-grc && npm run ui      # http://localhost:4317  (NOETIX_GRC_PORT to change)
```

A local dashboard over the same register the MCP tools use, so changes made in Claude Code and in the browser stay in sync. It has five views:

- **Dashboard**: KPIs, a 5×5 risk heatmap, top risks and coverage per framework
- **Risk register**: add risks with a live score preview, and edit likelihood, impact, treatment and status inline
- **Controls**: pick a framework, filter by domain or search, and set status, owner and evidence per control
- **Vendors**: add vendors, which are tiered automatically
- **Board report**: the markdown report, ready to copy or download

The UI is zero-dependency vanilla JS with light and dark mode. It binds to `127.0.0.1` only, rejects requests whose Host header isn't localhost (DNS rebinding), accepts only `application/json` writes (blocking cross-site form posts), caps request bodies at 64 KB and sends a strict CSP.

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

Noetix GRC supports, but does not replace, qualified auditors, legal counsel or certification bodies. Framework names belong to their respective owners (NIST, ISO/IEC, AICPA, CIS, ASD).
