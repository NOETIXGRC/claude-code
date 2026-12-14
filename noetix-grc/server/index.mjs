#!/usr/bin/env node
// Noetix GRC MCP server: newline-delimited JSON-RPC 2.0 over stdio.
// Zero dependencies so it runs anywhere Claude Code runs Node.

import { realpathSync } from 'node:fs'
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

const SERVER_INFO = { name: 'noetix-grc', version: '0.1.0' }
const PROTOCOL_VERSION = '2025-06-18'

const str = description => ({ type: 'string', description })
const int = (description, minimum = 1, maximum = 5) => ({ type: 'integer', minimum, maximum, description })
const enm = (values, description) => ({ type: 'string', enum: values, description })
const obj = (properties, required = []) => ({ type: 'object', properties, required, additionalProperties: false })
const FRAMEWORK = str('Framework key: nist-csf-2, iso-27001-2022, soc2, cis-v8, essential-eight, nis2, dora, pci-dss-4')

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
    run: () => ({ frameworks: listFrameworks(), domains: DOMAINS }),
  },
  {
    name: 'grc_get_controls',
    description: 'List or search controls in a framework, optionally filtered by domain.',
    inputSchema: obj({ framework: FRAMEWORK, domain: str('Domain key from grc_list_frameworks'), search: str('Text search on id/title') }, ['framework']),
    run: a => searchControls(a),
  },
  {
    name: 'grc_crosswalk',
    description: 'Map a control to related controls in other frameworks via shared domains (indicative, not authoritative).',
    inputSchema: obj(
      { framework: FRAMEWORK, control_id: str('Control id, e.g. 8.5 or PR.AA'), targets: { type: 'array', items: { type: 'string' }, description: 'Target framework keys (default: all others)' } },
      ['framework', 'control_id'],
    ),
    run: a => crosswalk(a.framework, a.control_id, a.targets),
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
]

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
          instructions: 'Noetix GRC: risk register, control frameworks, gap assessments, vendor tiering and board reporting.',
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
