#!/usr/bin/env node
// Noetix GRC MCP server: newline-delimited JSON-RPC 2.0 over stdio.
// Zero dependencies so it runs anywhere Claude Code runs Node.

import { existsSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs'
import { dirname, extname, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { pathToFileURL } from 'node:url'
import { DOMAINS } from './data/frameworks.mjs'
import { MODULES } from './data/modules.mjs'
import {
  CONTROL_STATUSES,
  GrcError,
  GrcStore,
  RISK_STATUSES,
  TREATMENTS,
  crosswalk,
  listFrameworks,
  searchControls,
  scoreRisk,
} from './lib/grc.mjs'

const SERVER_INFO = { name: 'noetix-grc', version: '0.3.0' }
const PROTOCOL_VERSION = '2025-06-18'

const str = description => ({ type: 'string', description })
const int = (description, minimum = 1, maximum = 5) => ({ type: 'integer', minimum, maximum, description })
const enm = (values, description) => ({ type: 'string', enum: values, description })
const obj = (properties, required = []) => ({ type: 'object', properties, required, additionalProperties: false })
const FRAMEWORK = str('Framework key: nist-csf-2, iso-27001-2022, soc2, cis-v8, essential-eight, nis2, dora, pci-dss-4, or a custom key from grc_list_frameworks')
const MAX_FILE = 10 * 1024 * 1024

const riskFields = {
  title: str('Short risk statement'),
  description: str('Cause → event → consequence'),
  category: str('e.g. cyber, privacy, third-party, operational'),
  owner: str('Accountable risk owner'),
  likelihood: int('Inherent likelihood 1 (rare) – 5 (almost certain)'),
  impact: int('Inherent impact 1 (negligible) – 5 (severe)'),
  residual_likelihood: int('Residual likelihood after treatment'),
  residual_impact: int('Residual impact after treatment'),
  treatment: enm(TREATMENTS, 'Risk treatment option'),
  status: enm(RISK_STATUSES, 'Lifecycle status'),
  controls: { type: 'array', items: { type: 'string' }, description: 'Mitigating controls, e.g. "iso-27001-2022:8.5"' },
  due_date: str('Treatment due date (YYYY-MM-DD)'),
}

const TOOLS = [
  {
    name: 'grc_list_frameworks',
    description: 'List supported control frameworks and the shared domains used for crosswalks.',
    inputSchema: obj({}),
    run: (_, s) => (s.load(), { frameworks: listFrameworks(), domains: DOMAINS }),
  },
  {
    name: 'grc_get_controls',
    description: 'List or search controls in a framework, optionally filtered by domain.',
    inputSchema: obj({ framework: FRAMEWORK, domain: str('Domain key from grc_list_frameworks'), search: str('Text search on id/title') }, ['framework']),
    run: (a, s) => (s.load(), searchControls(a)),
  },
  {
    name: 'grc_crosswalk',
    description: 'Map a control to related controls in other frameworks via shared domains (indicative, not authoritative).',
    inputSchema: obj(
      { framework: FRAMEWORK, control_id: str('Control id, e.g. 8.5 or PR.AA'), targets: { type: 'array', items: { type: 'string' }, description: 'Target framework keys (default: all others)' } },
      ['framework', 'control_id'],
    ),
    run: (a, s) => (s.load(), crosswalk(a.framework, a.control_id, a.targets)),
  },
  {
    name: 'grc_score_risk',
    description: 'Score likelihood × impact on the 5×5 matrix without saving anything.',
    inputSchema: obj({ likelihood: riskFields.likelihood, impact: riskFields.impact }, ['likelihood', 'impact']),
    run: a => scoreRisk(a.likelihood, a.impact),
  },
  {
    name: 'grc_risk_add',
    description: 'Add a risk to the register. Score and rating are calculated automatically.',
    inputSchema: obj(riskFields, ['title', 'likelihood', 'impact']),
    run: (a, s) => s.addRisk(a),
  },
  {
    name: 'grc_risk_update',
    description: 'Update fields on an existing risk (re-scored automatically).',
    inputSchema: obj({ id: str('Risk id, e.g. R-1a2b3c4d'), ...riskFields }, ['id']),
    run: ({ id, ...changes }, s) => s.updateRisk(id, changes),
  },
  {
    name: 'grc_risk_list',
    description: 'List risks sorted by score, optionally filtered.',
    inputSchema: obj({ status: enm(RISK_STATUSES, 'Filter by status'), min_score: int('Minimum inherent score', 1, 25), owner: str('Filter by owner') }),
    run: (a, s) => s.listRisks(a),
  },
  {
    name: 'grc_control_set_status',
    description: 'Record implementation status, owner, evidence and notes for a control.',
    inputSchema: obj(
      {
        framework: FRAMEWORK,
        control_id: str('Control id'),
        status: enm(CONTROL_STATUSES, 'Implementation status'),
        owner: str('Control owner'),
        evidence: str('Evidence reference to append (link, doc name, ticket)'),
        notes: str('Assessor notes'),
      },
      ['framework', 'control_id', 'status'],
    ),
    run: (a, s) => s.setControlStatus(a),
  },
  {
    name: 'grc_gap_assessment',
    description: 'Coverage %, per-domain coverage and the list of open gaps for a framework.',
    inputSchema: obj({ framework: FRAMEWORK }, ['framework']),
    run: (a, s) => s.gapAssessment(a.framework),
  },
  {
    name: 'grc_report',
    description: 'Generate a markdown executive/board posture report (risks, heatmap, coverage, vendors).',
    inputSchema: obj({ framework: FRAMEWORK }),
    run: (a, s) => s.report(a),
  },
  {
    name: 'grc_delete',
    description: 'Delete a record (risk, asset, vendor, incident, policy, action, audit or finding). Refused while other records link to it.',
    inputSchema: obj({ module: enm(['risks', ...Object.keys(MODULES)], 'Module the record belongs to'), id: str('Record id') }, ['module', 'id']),
    run: (a, s) => s.deleteRecord(a.module, a.id),
  },
  {
    name: 'grc_calendar',
    description: 'Compliance calendar: overdue and upcoming due dates across risks, actions, findings, policy reviews, incident notifications, audits and vendor renewals.',
    inputSchema: obj({ days: int('How many days ahead to include (default 90)', 1, 3650) }),
    run: (a, s) => s.calendar(a),
  },
  {
    name: 'grc_activity',
    description: 'Recent changes to the register (who-did-what audit trail of creates, updates and deletes).',
    inputSchema: obj({ limit: int('Number of entries (default 100)', 1, 500) }),
    run: (a, s) => s.activity(a),
  },
  {
    name: 'grc_export',
    description: 'Export the whole register as JSON for backup or migration.',
    inputSchema: obj({}),
    run: (_, s) => s.exportRegister(),
  },
  ...moduleTools(),
  ...libraryTools(),
]

// Policy library, imports (the AI worker's inputs) and custom frameworks.
function libraryTools() {
  const controlSchema = obj({
    id: str('Control id as written in the source, e.g. "ICS-04" or "5.2.1"'),
    title: str('Short control title (long text goes in description)'),
    description: str('Full requirement text'),
    domains: { type: 'array', items: enm(Object.keys(DOMAINS), 'Domain'), description: 'Shared domains, used by grc_crosswalk' },
  }, ['id', 'title'])
  return [
    {
      name: 'grc_policy_get',
      description: 'Get a policy library document with its full Markdown content and version history. Pass version_id to read an older version.',
      inputSchema: obj({ id: str('Policy id'), version_id: str('Optional version id from the history') }, ['id']),
      run: (a, s) => (a.version_id ? s.getPolicyVersion(a.id, a.version_id) : s.getPolicy(a.id)),
    },
    {
      name: 'grc_policy_restore',
      description: 'Restore an earlier version of a policy\'s content. The restore is itself saved as a new version.',
      inputSchema: obj({ id: str('Policy id'), version_id: str('Version id from grc_policy_get') }, ['id', 'version_id']),
      run: (a, s) => s.restorePolicyVersion(a.id, a.version_id),
    },
    {
      name: 'grc_policy_export_docx',
      description: 'Write a policy to a Word (.docx) file, with its title and document control line.',
      inputSchema: obj({ id: str('Policy id'), path: str('Output .docx path (relative to the project)'), overwrite: { type: 'boolean', description: 'Replace an existing file' } }, ['id', 'path']),
      run: (a, s) => {
        const path = resolve(a.path)
        if (extname(path).toLowerCase() !== '.docx') throw new GrcError('path must end in .docx')
        if (!existsSync(dirname(path))) throw new GrcError(`Folder ${dirname(path)} does not exist`)
        if (existsSync(path) && !a.overwrite) throw new GrcError(`${path} already exists. Pass overwrite: true to replace it.`)
        const { buffer } = s.policyDocx(a.id)
        writeFileSync(path, buffer)
        return { written: path, bytes: buffer.length }
      },
    },
    {
      name: 'grc_import_file',
      description: 'Import a local Word (.docx), Excel (.xlsx) or CSV file. It is parsed locally into Markdown (Word) or rows (Excel, CSV) and stored as an import for review.',
      inputSchema: obj({ path: str('Path to the file') }, ['path']),
      run: (a, s) => {
        const path = resolve(a.path)
        if (!['.docx', '.xlsx', '.csv'].includes(extname(path).toLowerCase())) throw new GrcError('Only .docx, .xlsx and .csv files can be imported. Save older .doc or .xls files in the new format first.')
        if (!existsSync(path) || !statSync(path).isFile()) throw new GrcError(`File not found: ${path}`)
        if (statSync(path).size > MAX_FILE) throw new GrcError('The file is larger than 10 MB')
        const meta = s.addImport({ file_name: path, data: readFileSync(path) })
        return s.readImport(meta.id)
      },
    },
    {
      name: 'grc_import_list',
      description: 'List imported files. Files the user queued in the web UI for the AI worker have status "queued".',
      inputSchema: obj({ status: enm(['parsed', 'queued', 'done', 'dismissed'], 'Filter by status') }),
      run: (a, s) => s.listImports(a),
    },
    {
      name: 'grc_import_read',
      description: 'Read an import page by page. Word: Markdown in character windows (offset, limit). Excel/CSV: without sheet, a summary of the sheets; with sheet (index or name), rows in windows.',
      inputSchema: obj({ id: str('Import id'), sheet: str('Sheet index or name (Excel/CSV only)'), offset: int('Start character (Word) or row (sheet)', 0, 10_000_000), limit: int('Characters (max 60000) or rows (max 1000)', 1, 60000) }, ['id']),
      run: (a, s) => s.readImport(a.id, a),
    },
    {
      name: 'grc_import_to_policy',
      description: 'Create a draft in the policy library from an import: the Word document as-is, or one sheet as a table. Refine it afterwards with grc_policy_update.',
      inputSchema: obj({ id: str('Import id'), title: str('Document title (defaults to the file title)'), type: enm(MODULES.policies.fields.type.values, 'Document type'), owner: str('Owner'), sheet: str('Sheet index or name (Excel/CSV only)') }, ['id']),
      run: (a, s) => s.importToPolicy(a.id, a),
    },
    {
      name: 'grc_import_to_framework',
      description: 'Create a custom framework from one sheet of an Excel/CSV import, using column numbers (0 = first column). For full control (domains, cleaned titles) use grc_framework_create instead.',
      inputSchema: obj({
        id: str('Import id'), sheet: str('Sheet index or name'), key: str('New framework key, e.g. acme-ics'), name: str('Framework name'),
        id_column: int('Column with control ids', 0, 59), title_column: int('Column with control titles', 0, 59),
        description_column: int('Column with requirement text', 0, 59), domain_column: int('Column with domain names', 0, 59),
        header: { type: 'boolean', description: 'First row is a header (default true)' },
      }, ['id', 'key', 'name', 'id_column', 'title_column']),
      run: (a, s) => s.importToFramework(a.id, a),
    },
    {
      name: 'grc_import_update',
      description: 'Record the outcome of processing an import: status done or dismissed, notes for the user (gaps, decisions, open questions), and the policies or framework created.',
      inputSchema: obj({ id: str('Import id'), status: enm(['parsed', 'queued', 'done', 'dismissed'], 'New status'), notes: str('Summary for the user'), policies: { type: 'array', items: { type: 'string' }, description: 'Policy ids created or updated' }, framework: str('Framework key created') }, ['id']),
      run: ({ id, status, notes, policies, framework }, s) => s.updateImport(id, { status, notes, ...((policies || framework) && { result: { policies, framework } }) }),
    },
    {
      name: 'grc_framework_create',
      description: 'Create (or with replace: true, overwrite) a custom control framework, e.g. an internal control standard or a regulator checklist. Tag each control with domains so grc_crosswalk can relate it to the built-in frameworks.',
      inputSchema: obj({
        key: str('Lowercase key, 2–40 letters, digits or hyphens'), name: str('Framework name'), level: str('What one item is, e.g. control, requirement, article'),
        description: str('What the framework is and where it comes from'), source: str('Source document'),
        controls: { type: 'array', items: controlSchema, description: 'The controls' },
        replace: { type: 'boolean', description: 'Overwrite an existing custom framework with this key' },
      }, ['key', 'name', 'controls']),
      run: (a, s) => s.createFramework(a),
    },
    {
      name: 'grc_framework_delete',
      description: 'Delete a custom framework and its control statuses. Refused while risks, policies or findings still reference its controls.',
      inputSchema: obj({ key: str('Custom framework key') }, ['key']),
      run: (a, s) => s.deleteFramework(a.key),
    },
  ]
}

// add / update / list tools for every record module, generated from its field definitions.
function fieldSchema(spec) {
  const description = spec.hint ? `${spec.label} (${spec.hint})` : spec.label
  switch (spec.type) {
    case 'enum':
      return enm(spec.values, description)
    case 'int':
      return int(description, spec.min, spec.max)
    case 'bool':
      return { type: 'boolean', description }
    case 'list':
    case 'controls':
      return { type: 'array', items: { type: 'string' }, description }
    case 'date':
      return str(`${description}, YYYY-MM-DD`)
    case 'ref':
      return str(`${description}: id of an existing ${MODULES[spec.module].singular}`)
    default:
      return str(description)
  }
}

function moduleTools() {
  return Object.entries(MODULES).flatMap(([key, m]) => {
    const props = Object.fromEntries(Object.entries(m.fields).map(([f, spec]) => [f, fieldSchema(spec)]))
    const updateProps = { ...props, ...Object.fromEntries(Object.entries(m.updateOnly ?? {}).map(([f, spec]) => [f, fieldSchema(spec)])) }
    const required = Object.entries(m.fields).filter(([, spec]) => spec.required).map(([f]) => f)
    const filters = {
      ...(m.statusField && { status: m.fields[m.statusField] && fieldSchema(m.fields[m.statusField]) }),
      ...(m.fields.owner && { owner: str('Filter by owner') }),
      ...(m.dueField && { overdue: { type: 'boolean', description: 'Only overdue records' } }),
      open: { type: 'boolean', description: 'true = only open records, false = only finished ones' },
      search: str('Text search across all fields'),
    }
    return [
      {
        name: `grc_${m.singular}_add`,
        description: `Add a ${m.singular}. ${m.description}.`,
        inputSchema: obj(props, required),
        run: (a, s) => s.createRecord(key, a),
      },
      {
        name: `grc_${m.singular}_update`,
        description: `Update a ${m.singular}. Send only the fields to change; an empty string clears an optional field.`,
        inputSchema: obj({ id: str(`${m.singular} id`), ...updateProps }, ['id']),
        run: ({ id, ...changes }, s) => s.updateRecord(key, id, changes),
      },
      {
        name: `grc_${m.singular}_list`,
        description: `List ${m.label.toLowerCase()}, with overdue flags.`,
        inputSchema: obj(filters),
        run: (a, s) => s.listRecords(key, a),
      },
    ]
  })
}

export function createHandler(store = new GrcStore()) {
  const tools = new Map(TOOLS.map(t => [t.name, t]))

  return function handle(msg) {
    const { id, method, params } = msg
    const ok = result => ({ jsonrpc: '2.0', id, result })
    const err = (code, message) => ({ jsonrpc: '2.0', id: id ?? null, error: { code, message } })

    switch (method) {
      case 'initialize':
        return ok({
          protocolVersion: params?.protocolVersion ?? PROTOCOL_VERSION,
          capabilities: { tools: {} },
          serverInfo: SERVER_INFO,
          instructions: 'Noetix GRC: risk register, control frameworks (built-in and custom), gap assessments, policy library with version history, Word/Excel/CSV imports, vendors, incidents, audits, actions and board reporting.',
        })
      case 'ping':
        return ok({})
      case 'tools/list':
        return ok({ tools: TOOLS.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })) })
      case 'tools/call': {
        const tool = tools.get(params?.name)
        if (!tool) return err(-32602, `Unknown tool: ${params?.name}`)
        try {
          const out = tool.run(params.arguments ?? {}, store)
          const text = typeof out === 'string' ? out : JSON.stringify(out, null, 2)
          return ok({ content: [{ type: 'text', text }] })
        } catch (e) {
          // Validation errors go back to the model so it can correct the call.
          if (e instanceof GrcError) return ok({ content: [{ type: 'text', text: e.message }], isError: true })
          throw e
        }
      }
      default:
        if (id === undefined) return null // notification, e.g. notifications/initialized
        return err(-32601, `Method not found: ${method}`)
    }
  }
}

function main() {
  const handle = createHandler()
  const rl = createInterface({ input: process.stdin })
  rl.on('line', line => {
    if (!line.trim()) return
    let msg
    try {
      msg = JSON.parse(line)
    } catch {
      process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } })}\n`)
      return
    }
    let res
    try {
      res = handle(msg)
    } catch (e) {
      process.stderr.write(`noetix-grc: ${e.stack ?? e}\n`)
      res = { jsonrpc: '2.0', id: msg.id ?? null, error: { code: -32603, message: 'Internal error' } }
    }
    if (res) process.stdout.write(`${JSON.stringify(res)}\n`)
  })
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) main()
