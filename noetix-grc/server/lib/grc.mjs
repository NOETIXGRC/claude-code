import { randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { DOMAINS, FRAMEWORKS } from '../data/frameworks.mjs'
import { MODULES } from '../data/modules.mjs'
import { parseMarkdown, wordCount } from './markdown.mjs'
import { OfficeError, markdownToDocx, parseOfficeFile, sheetToMarkdown } from './office.mjs'

export const CONTROL_STATUSES = ['not_started', 'partial', 'implemented', 'not_applicable']
export const RISK_STATUSES = ['open', 'in_treatment', 'accepted', 'closed']
export const TREATMENTS = ['mitigate', 'accept', 'transfer', 'avoid']
const STATUS_WEIGHT = { not_started: 0, partial: 0.5, implemented: 1 }
const MAX_STRING = 300
const MAX_TEXT = 5000
const MAX_LIST = 50
const MAX_ACTIVITY = 500
const MAX_DOC = 400_000
const MAX_VERSIONS = 30 // kept per policy
const MAX_IMPORTS = 30
const MAX_FRAMEWORK_CONTROLS = 3000

export class GrcError extends Error {}

function fail(message) {
  throw new GrcError(message)
}

// ---------- Frameworks ----------

// Custom frameworks live in the register; the store refreshes this view on every load.
let CUSTOM = {}
const allFrameworks = () => ({ ...FRAMEWORKS, ...CUSTOM })

export function getFramework(key) {
  const fw = Object.hasOwn(FRAMEWORKS, key) ? FRAMEWORKS[key] : Object.hasOwn(CUSTOM, key) ? CUSTOM[key] : null
  if (!fw) fail(`Unknown framework "${key}". Use one of: ${Object.keys(allFrameworks()).join(', ')}`)
  return fw
}

export function findControl(frameworkKey, controlId) {
  const ctl = getFramework(frameworkKey).controls.find(
    x => x.id.toLowerCase() === String(controlId).trim().toLowerCase(),
  )
  if (!ctl) fail(`Control "${controlId}" not found in ${frameworkKey}`)
  return ctl
}

export function listFrameworks() {
  return Object.entries(allFrameworks()).map(([key, fw]) => ({
    key,
    name: fw.name,
    level: fw.level,
    controls: fw.controls.length,
    ...(fw.custom && { custom: true, source: fw.source ?? '', description: fw.description ?? '' }),
  }))
}

export function searchControls({ framework, domain, search } = {}) {
  const fw = getFramework(framework)
  if (domain && !DOMAINS[domain]) fail(`Unknown domain "${domain}". Use one of: ${Object.keys(DOMAINS).join(', ')}`)
  const q = search?.toLowerCase()
  return fw.controls.filter(
    x =>
      (!domain || x.domains.includes(domain)) &&
      (!q || x.id.toLowerCase().includes(q) || x.title.toLowerCase().includes(q) || (x.description ?? '').toLowerCase().includes(q)),
  )
}

// Related controls in other frameworks, ranked by number of shared domains.
export function crosswalk(frameworkKey, controlId, targets) {
  const source = findControl(frameworkKey, controlId)
  const targetKeys = targets?.length ? targets : Object.keys(allFrameworks()).filter(k => k !== frameworkKey)
  const result = {}
  for (const key of targetKeys) {
    result[key] = getFramework(key)
      .controls.map(x => ({ ...x, shared: x.domains.filter(d => source.domains.includes(d)) }))
      .filter(x => x.shared.length > 0)
      .sort((a, b) => b.shared.length - a.shared.length)
      .map(({ id, title, shared }) => ({ id, title, shared_domains: shared }))
  }
  return { source: { framework: frameworkKey, ...source }, related: result }
}

// ---------- Risk scoring ----------

function intInRange(value, name, min = 1, max = 5) {
  const n = Number(value)
  if (!Number.isInteger(n) || n < min || n > max) fail(`${name} must be an integer from ${min} to ${max}`)
  return n
}

export function rating(score) {
  if (score >= 20) return 'critical'
  if (score >= 12) return 'high'
  if (score >= 5) return 'medium'
  return 'low'
}

export function scoreRisk(likelihood, impact) {
  const score = intInRange(likelihood, 'likelihood') * intInRange(impact, 'impact')
  return { score, rating: rating(score) }
}

// ---------- Vendor tiering ----------

const DATA_ACCESS_LEVELS = ['none', 'internal', 'confidential', 'restricted']

export function vendorTier(criticality, dataAccess) {
  const crit = intInRange(criticality, 'criticality', 1, 3)
  const access = DATA_ACCESS_LEVELS.indexOf(dataAccess)
  if (access < 0) fail(`data_access must be one of: ${DATA_ACCESS_LEVELS.join(', ')}`)
  const points = crit + access
  if (points >= 5) return { tier: 1, review: 'annual full assessment + SOC 2 / ISO 27001 evidence' }
  if (points >= 3) return { tier: 2, review: 'annual questionnaire' }
  return { tier: 3, review: 'onboarding check only' }
}

// ---------- Dates ----------

export const today = () => new Date().toISOString().slice(0, 10)

function addDays(date, days) {
  const d = new Date(`${date}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

function isDate(value) {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`))
}

// ---------- Record modules ----------

export function getModule(key) {
  const m = MODULES[key]
  if (!m) fail(`Unknown module "${key}". Use one of: ${Object.keys(MODULES).join(', ')}`)
  return m
}

// "iso-27001-2022:8.5" -> canonical "iso-27001-2022:8.5", rejecting unknown frameworks or controls.
export function parseControlRef(ref) {
  const i = String(ref).indexOf(':')
  if (i < 1) fail(`Control reference "${ref}" must look like framework:control, e.g. iso-27001-2022:8.5`)
  const fw = ref.slice(0, i).trim()
  return `${fw}:${findControl(fw, ref.slice(i + 1)).id}`
}

function coerceField(key, spec, value, data) {
  if (value === undefined || value === null || value === '') return undefined
  const asString = max => {
    if (typeof value !== 'string') fail(`${key} must be text`)
    if (value.length > max) fail(`${key} must be at most ${max} characters`)
    return value.trim() || undefined
  }
  const asList = () => {
    const items = typeof value === 'string' ? value.split(',') : value
    if (!Array.isArray(items) || items.some(v => typeof v !== 'string' || v.length > MAX_STRING)) fail(`${key} must be a list of short text values`)
    if (items.length > MAX_LIST) fail(`${key} can hold at most ${MAX_LIST} items`)
    return items.map(v => v.trim()).filter(Boolean)
  }
  switch (spec.type) {
    case 'string':
      return asString(MAX_STRING)
    case 'text':
      return asString(MAX_TEXT)
    case 'markdown':
      return asString(MAX_DOC)
    case 'enum':
      if (!spec.values.includes(value)) fail(`${key} must be one of: ${spec.values.join(', ')}`)
      return value
    case 'int':
      return intInRange(value, key, spec.min, spec.max)
    case 'bool':
      if (typeof value !== 'boolean') fail(`${key} must be true or false`)
      return value
    case 'date':
      if (!isDate(value)) fail(`${key} must be a date in YYYY-MM-DD format`)
      return value
    case 'list':
      return asList()
    case 'controls':
      return asList().map(parseControlRef)
    case 'ref': {
      const id = asString(MAX_STRING)
      if (id && !data[spec.module].some(r => r.id === id)) fail(`${key}: no ${MODULES[spec.module].singular} with id ${id}`)
      return id
    }
    default:
      fail(`Unsupported field type ${spec.type}`)
  }
}

function fieldDefault(spec) {
  return spec.default === 'today' ? today() : spec.default
}

// Module-specific rules that run after validation.
const DERIVE = {
  vendors: rec => Object.assign(rec, vendorTier(rec.criticality, rec.data_access)),
  incidents: (rec, prev, input) => {
    rec.timeline = [...(prev?.timeline ?? [])]
    const at = new Date().toISOString()
    if (!prev) rec.timeline.push({ at, note: `Incident recorded (${rec.status})` })
    else if (prev.status !== rec.status) rec.timeline.push({ at, note: `Status changed: ${prev.status} → ${rec.status}` })
    const note = coerceField('note', MODULES.incidents.updateOnly.note, input.note)
    if (note) rec.timeline.push({ at, note })
  },
  policies: (rec, prev, input, data) => {
    const reapproved = prev && rec.approved_on && prev.approved_on !== rec.approved_on && !Object.hasOwn(input, 'review_due')
    if (rec.approved_on && (!rec.review_due || reapproved)) rec.review_due = addDays(rec.approved_on, 365)
    rec.words = wordCount(rec.body)
    if ((rec.body ?? '') !== (prev?.body ?? '') || (prev && rec.version !== prev.version && rec.body)) {
      const note = coerceField('change_note', MODULES.policies.updateOnly.change_note, input.change_note) ?? (prev ? 'Edited' : 'Created')
      data.policy_versions.push({
        id: `PV-${randomUUID().slice(0, 8)}`,
        policy_id: rec.id,
        version: rec.version,
        title: rec.title,
        body: rec.body ?? '',
        words: rec.words,
        note,
        saved_at: new Date().toISOString(),
      })
      const mine = data.policy_versions.filter(v => v.policy_id === rec.id)
      if (mine.length > MAX_VERSIONS) {
        const drop = new Set(mine.slice(0, mine.length - MAX_VERSIONS).map(v => v.id))
        data.policy_versions = data.policy_versions.filter(v => !drop.has(v.id))
      }
    }
  },
}

function isDone(m, rec) {
  return Boolean(m.statusField && m.doneStatuses?.includes(rec[m.statusField]))
}

// The record's due date, if it still matters (not finished, and in a status where the date applies).
function activeDue(m, rec) {
  if (!m.dueField || !rec[m.dueField] || isDone(m, rec)) return null
  if (m.dueStatuses && !m.dueStatuses.includes(rec[m.statusField])) return null
  return rec[m.dueField]
}

function logActivity(data, action, module, id, title) {
  data.activity.unshift({ at: new Date().toISOString(), action, module, id, title })
  if (data.activity.length > MAX_ACTIVITY) data.activity.length = MAX_ACTIVITY
}

// ---------- Store ----------

const emptyRegister = () => ({
  version: 1,
  risks: [],
  controls: {},
  ...Object.fromEntries(Object.keys(MODULES).map(k => [k, []])),
  activity: [],
  policy_versions: [],
  imports: [],
  custom_frameworks: {},
})

export class GrcStore {
  constructor(dir = process.env.NOETIX_GRC_DIR || join(process.cwd(), '.noetix-grc')) {
    this.file = resolve(dir, 'register.json')
  }

  load() {
    try {
      const data = { ...emptyRegister(), ...JSON.parse(readFileSync(this.file, 'utf8')) }
      CUSTOM = data.custom_frameworks
      return data
    } catch (err) {
      if (err.code === 'ENOENT') {
        const data = emptyRegister()
        CUSTOM = data.custom_frameworks
        return data
      }
      throw err
    }
  }

  // Atomic write so a crash mid-save cannot corrupt the register.
  save(data) {
    mkdirSync(dirname(this.file), { recursive: true, mode: 0o700 })
    const tmp = `${this.file}.${process.pid}.tmp`
    writeFileSync(tmp, `${JSON.stringify(data, null, 2)}\n`, { mode: 0o600 })
    renameSync(tmp, this.file)
  }

  update(fn) {
    const data = this.load()
    const result = fn(data)
    this.save(data)
    return result
  }

  // ----- Risks -----

  addRisk(input) {
    if (!input?.title?.trim()) fail('title is required')
    const now = new Date().toISOString()
    const risk = {
      id: `R-${randomUUID().slice(0, 8)}`,
      title: input.title.trim(),
      description: input.description ?? '',
      category: input.category ?? 'general',
      owner: input.owner ?? 'unassigned',
      likelihood: intInRange(input.likelihood, 'likelihood'),
      impact: intInRange(input.impact, 'impact'),
      treatment: input.treatment ?? 'mitigate',
      status: input.status ?? 'open',
      controls: input.controls ?? [],
      due_date: input.due_date ?? null,
      created_at: now,
      updated_at: now,
    }
    validateRiskEnums(risk)
    applyResidual(risk, input)
    Object.assign(risk, scoreRisk(risk.likelihood, risk.impact))
    return this.update(d => {
      d.risks.push(risk)
      logActivity(d, 'created', 'risks', risk.id, risk.title)
      return risk
    })
  }

  updateRisk(id, changes) {
    return this.update(d => {
      const risk = d.risks.find(r => r.id === id)
      if (!risk) fail(`Risk ${id} not found`)
      const editable = ['title', 'description', 'category', 'owner', 'likelihood', 'impact', 'treatment', 'status', 'controls', 'due_date']
      for (const key of editable) if (changes[key] !== undefined) risk[key] = changes[key]
      risk.likelihood = intInRange(risk.likelihood, 'likelihood')
      risk.impact = intInRange(risk.impact, 'impact')
      validateRiskEnums(risk)
      applyResidual(risk, changes)
      Object.assign(risk, scoreRisk(risk.likelihood, risk.impact))
      risk.updated_at = new Date().toISOString()
      logActivity(d, 'updated', 'risks', risk.id, risk.title)
      return risk
    })
  }

  listRisks({ status, min_score, owner } = {}) {
    return this.load()
      .risks.filter(
        r => (!status || r.status === status) && (!min_score || r.score >= min_score) && (!owner || r.owner === owner),
      )
      .sort((a, b) => b.score - a.score)
  }

  // ----- Controls -----

  setControlStatus({ framework, control_id, status, owner, evidence, notes }) {
    this.load() // refresh custom frameworks: another process may have changed them
    const ctl = findControl(framework, control_id)
    if (!CONTROL_STATUSES.includes(status)) fail(`status must be one of: ${CONTROL_STATUSES.join(', ')}`)
    return this.update(d => {
      d.controls[framework] ??= {}
      const prev = d.controls[framework][ctl.id] ?? {}
      const entry = {
        ...prev,
        status,
        owner: owner ?? prev.owner ?? 'unassigned',
        evidence: evidence ? [...(prev.evidence ?? []), evidence] : (prev.evidence ?? []),
        notes: notes ?? prev.notes ?? '',
        updated_at: new Date().toISOString(),
      }
      d.controls[framework][ctl.id] = entry
      logActivity(d, 'updated', 'controls', `${framework}:${ctl.id}`, `${ctl.title} → ${status.replace(/_/g, ' ')}`)
      return { framework, id: ctl.id, title: ctl.title, ...entry }
    })
  }

  controlsWithStatus(framework) {
    this.load() // refresh custom frameworks: another process may have changed them
    const state = this.load().controls[framework] ?? {}
    return getFramework(framework).controls.map(x => ({
      ...x,
      status: 'not_started',
      owner: '',
      evidence: [],
      notes: '',
      ...state[x.id],
    }))
  }

  gapAssessment(framework) {
    this.load() // refresh custom frameworks: another process may have changed them
    const fw = getFramework(framework)
    const state = this.load().controls[framework] ?? {}
    const rows = fw.controls.map(x => ({ ...x, status: state[x.id]?.status ?? 'not_started' }))
    const applicable = rows.filter(r => r.status !== 'not_applicable')
    const coverage = pct(applicable.reduce((s, r) => s + STATUS_WEIGHT[r.status], 0), applicable.length)

    const byDomain = {}
    for (const r of applicable) {
      for (const dom of r.domains) {
        byDomain[dom] ??= { domain: dom, label: DOMAINS[dom], total: 0, score: 0 }
        byDomain[dom].total++
        byDomain[dom].score += STATUS_WEIGHT[r.status]
      }
    }
    const domains = Object.values(byDomain)
      .map(x => ({ domain: x.domain, label: x.label, controls: x.total, coverage: pct(x.score, x.total) }))
      .sort((a, b) => a.coverage - b.coverage)

    const counts = Object.fromEntries(CONTROL_STATUSES.map(s => [s, rows.filter(r => r.status === s).length]))
    const gaps = applicable
      .filter(r => r.status !== 'implemented')
      .map(({ id, title, status, domains }) => ({ id, title, status, domains }))
    return { framework, name: fw.name, coverage, counts, domains, gaps }
  }

  // ----- Generic records (assets, vendors, incidents, policies, actions, audits, findings) -----

  createRecord(module, input = {}) {
    const m = getModule(module)
    return this.update(d => {
      const rec = buildRecord(m, module, input, null, d)
      d[module].push(rec)
      logActivity(d, 'created', module, rec.id, recordTitle(rec))
      return rec
    })
  }

  updateRecord(module, id, changes = {}) {
    const m = getModule(module)
    return this.update(d => {
      const i = d[module].findIndex(r => r.id === id)
      if (i < 0) fail(`No ${m.singular} with id ${id}`)
      const rec = buildRecord(m, module, changes, d[module][i], d)
      d[module][i] = rec
      logActivity(d, 'updated', module, rec.id, recordTitle(rec))
      return rec
    })
  }

  getRecord(module, id) {
    const m = getModule(module)
    const rec = this.load()[module].find(r => r.id === id)
    if (!rec) fail(`No ${m.singular} with id ${id}`)
    return decorate(m, rec)
  }

  listRecords(module, filters = {}) {
    const m = getModule(module)
    const q = filters.search?.toLowerCase()
    const records = this.load()[module]
    return records
      .map(r => decorate(m, r))
      .filter(
        r =>
          (!filters.status || r[m.statusField] === filters.status) &&
          (!filters.owner || r.owner === filters.owner) &&
          (!filters.overdue || r.overdue) &&
          (filters.open === undefined || filters.open === !isDone(m, r)) &&
          (!q || JSON.stringify(r).toLowerCase().includes(q)),
      )
      .sort((a, b) => String(a[m.dueField] ?? '9999').localeCompare(String(b[m.dueField] ?? '9999')) || String(a.created_at).localeCompare(String(b.created_at)))
      .map(r => {
        for (const [key, spec] of Object.entries(m.fields)) if (spec.type === 'markdown') delete r[key]
        return r
      })
  }

  // Deletes any record, including risks. Refuses while other records still link to it.
  deleteRecord(module, id) {
    if (module !== 'risks') getModule(module)
    return this.update(d => {
      const list = d[module]
      const i = list.findIndex(r => r.id === id)
      if (i < 0) fail(`No record with id ${id} in ${module}`)
      for (const [key, other] of Object.entries(MODULES)) {
        for (const [field, spec] of Object.entries(other.fields)) {
          const linked = spec.type === 'ref' && spec.module === module && d[key].filter(r => r[field] === id)
          if (linked?.length) fail(`${id} is still linked from ${linked.length} ${other.label.toLowerCase()} (${linked.map(r => r.id).join(', ')}). Remove those links first.`)
        }
      }
      const [removed] = list.splice(i, 1)
      if (module === 'policies') d.policy_versions = d.policy_versions.filter(v => v.policy_id !== id)
      logActivity(d, 'deleted', module, id, recordTitle(removed))
      return { deleted: id }
    })
  }

  // ----- Vendors (kept for the original tools and tests) -----

  addVendor(input) {
    return this.createRecord('vendors', input)
  }

  listVendors({ tier } = {}) {
    return this.listRecords('vendors')
      .filter(v => !tier || v.tier === tier)
      .sort((a, b) => a.tier - b.tier)
  }

  // ----- Calendar, activity, summary -----

  calendar({ days = 90 } = {}) {
    const now = today()
    const horizon = addDays(now, intInRange(days, 'days', 1, 3650))
    const data = this.load()
    const items = []
    const push = (date, module, rec, label) =>
      items.push({ date, module, id: rec.id, title: recordTitle(rec), owner: rec.owner ?? '', label, overdue: date < now })

    for (const r of data.risks) {
      if (r.due_date && !['closed', 'accepted'].includes(r.status)) push(r.due_date, 'risks', r, 'Risk treatment due')
    }
    for (const [key, m] of Object.entries(MODULES)) {
      for (const rec of data[key]) {
        const due = activeDue(m, rec)
        if (due) push(due, key, rec, m.dueLabel)
      }
    }
    return items.filter(x => x.date <= horizon).sort((a, b) => a.date.localeCompare(b.date))
  }

  activity({ limit = 100 } = {}) {
    return this.load().activity.slice(0, intInRange(limit, 'limit', 1, MAX_ACTIVITY))
  }

  summary() {
    const open = this.listRisks().filter(r => r.status !== 'closed')
    const openOf = key => this.listRecords(key, { open: true })
    return {
      risks: {
        open: open.length,
        by_rating: Object.fromEntries(['critical', 'high', 'medium', 'low'].map(k => [k, open.filter(r => r.rating === k).length])),
        top: open.slice(0, 5),
      },
      heatmap: this.heatmap(),
      frameworks: listFrameworks().map(fw => {
        const gap = this.gapAssessment(fw.key)
        return { ...fw, coverage: gap.coverage, counts: gap.counts }
      }),
      vendors: this.listVendors(),
      incidents: { open: openOf('incidents').length, critical: openOf('incidents').filter(r => ['high', 'critical'].includes(r.severity)).length },
      actions: { open: openOf('actions').length, overdue: openOf('actions').filter(r => r.overdue).length },
      policies: { total: this.listRecords('policies').length, review_overdue: openOf('policies').filter(r => r.overdue).length, in_review: this.listRecords('policies', { status: 'in_review' }).length },
      imports: { queued: this.load().imports.filter(x => x.status === 'queued').length },
      findings: { open: openOf('findings').length },
      assets: { total: this.listRecords('assets').length, sensitive: this.listRecords('assets').filter(a => ['confidential', 'restricted'].includes(a.classification)).length },
      upcoming: this.calendar({ days: 30 }).slice(0, 8),
    }
  }

  // ----- Backup and restore -----

  exportRegister() {
    return { exported_at: new Date().toISOString(), ...this.load() }
  }

  importRegister(input) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) fail('Backup must be a JSON object')
    if (input.version !== 1) fail('Unsupported backup version (expected 1)')
    const next = emptyRegister()
    for (const key of ['risks', ...Object.keys(MODULES), 'activity']) {
      const list = input[key] ?? []
      if (!Array.isArray(list) || list.some(r => !r || typeof r !== 'object' || (key !== 'activity' && typeof r.id !== 'string'))) {
        fail(`Backup field "${key}" must be a list of records with ids`)
      }
      next[key] = list
    }
    for (const key of ['policy_versions', 'imports']) {
      const list = input[key] ?? []
      if (!Array.isArray(list) || list.some(r => !r || typeof r !== 'object' || typeof r.id !== 'string')) fail(`Backup field "${key}" must be a list of records with ids`)
      next[key] = list
    }
    const custom = input.custom_frameworks ?? {}
    if (typeof custom !== 'object' || Array.isArray(custom)) fail('Backup field "custom_frameworks" must be an object')
    for (const [key, fw] of Object.entries(custom)) next.custom_frameworks[key] = validateFramework(key, fw)
    CUSTOM = next.custom_frameworks
    if (input.controls && (typeof input.controls !== 'object' || Array.isArray(input.controls))) fail('Backup field "controls" must be an object')
    for (const fw of Object.keys(input.controls ?? {})) getFramework(fw)
    next.controls = input.controls ?? {}
    const counts = ['risks', ...Object.keys(MODULES)].map(k => `${next[k].length} ${k}`).join(', ')
    logActivity(next, 'imported', 'register', '-', counts)
    this.save(next)
    return { imported: counts }
  }

  // ----- Policy library -----

  getPolicy(id) {
    const policy = this.getRecord('policies', id)
    const versions = this.load().policy_versions
      .filter(v => v.policy_id === id)
      .map(({ body, ...meta }) => meta)
      .reverse()
    return { ...policy, body: policy.body ?? '', versions }
  }

  getPolicyVersion(id, versionId) {
    const v = this.load().policy_versions.find(x => x.id === versionId && x.policy_id === id)
    if (!v) fail(`No version ${versionId} for policy ${id}`)
    return v
  }

  restorePolicyVersion(id, versionId) {
    const v = this.getPolicyVersion(id, versionId)
    return this.updateRecord('policies', id, { body: v.body, change_note: `Restored the version saved ${v.saved_at.slice(0, 16).replace('T', ' ')} UTC` })
  }

  // A Word file for the policy: title, a document control line, then the content.
  policyDocx(id) {
    const p = this.getPolicy(id)
    const body = p.body.trim()
    const first = parseMarkdown(body)[0]
    const hasTitle = first?.type === 'heading' && first.level === 1
    const meta = [`Version ${p.version}`, `Owner: ${p.owner}`, `Status: ${p.status.replace('_', ' ')}`, p.approved_on && `Approved ${p.approved_on}`, p.review_due && `Next review ${p.review_due}`].filter(Boolean).join(' · ')
    const esc = s => s.replace(/[\\`*_[\]|#]/g, '\\$&')
    // The document control line goes straight under the title, whether the body has its own title or not.
    const [titleLine, rest] = hasTitle ? [body.split('\n')[0], body.split('\n').slice(1).join('\n').trim()] : [`# ${esc(p.title)}`, body]
    const md = [titleLine, `*${esc(meta)}*`, rest].filter(Boolean).join('\n\n')
    const safeName = p.title.replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '-').slice(0, 80) || p.id
    return { file_name: `${safeName}-v${p.version.replace(/[^\w.-]/g, '')}.docx`, buffer: markdownToDocx(md, { title: p.title }) }
  }

  // ----- Imports (Word, Excel, CSV) -----

  addImport({ file_name, data }) {
    const name = String(file_name ?? '').split(/[\\/]/).pop().trim()
    if (!name || name.length > 200) fail('file_name is required (at most 200 characters)')
    if (!data?.length) fail('The file is empty')
    let parsed
    try {
      parsed = parseOfficeFile(name, data)
    } catch (err) {
      if (err instanceof OfficeError) fail(err.message)
      throw err
    }
    const now = new Date().toISOString()
    const rec = {
      id: `IMP-${randomUUID().slice(0, 8)}`,
      file_name: name,
      kind: parsed.kind,
      size: data.length,
      status: 'parsed',
      title: parsed.kind === 'docx' ? parsed.title || name.replace(/\.[^.]+$/, '') : name.replace(/\.[^.]+$/, ''),
      summary: importSummary(parsed),
      content: parsed.kind === 'docx'
        ? { markdown: parsed.markdown, headings: parsed.headings, stats: parsed.stats }
        : { sheets: parsed.sheets },
      notes: '',
      result: null,
      created_at: now,
      updated_at: now,
    }
    return this.update(d => {
      d.imports.unshift(rec)
      if (d.imports.length > MAX_IMPORTS) {
        const i = d.imports.findLastIndex(x => ['done', 'dismissed'].includes(x.status))
        if (i < 0) fail(`There are already ${MAX_IMPORTS} imports waiting. Finish or delete some first.`)
        d.imports.splice(i, 1)
      }
      logActivity(d, 'uploaded', 'imports', rec.id, name)
      return importMeta(rec)
    })
  }

  listImports({ status } = {}) {
    return this.load().imports.filter(x => !status || x.status === status).map(importMeta)
  }

  getImport(id) {
    const rec = this.load().imports.find(x => x.id === id)
    if (!rec) fail(`No import with id ${id}`)
    return rec
  }

  // Paged reading for the AI worker: Markdown in character windows, sheets in row windows.
  readImport(id, { sheet, offset = 0, limit } = {}) {
    const rec = this.getImport(id)
    const start = Math.max(0, Number(offset) || 0)
    if (rec.kind === 'docx') {
      const size = Math.min(Number(limit) || 30000, 60000)
      const md = rec.content.markdown
      return { ...importMeta(rec), headings: rec.content.headings, offset: start, total_characters: md.length, markdown: md.slice(start, start + size), more: start + size < md.length }
    }
    const sheets = rec.content.sheets
    if (sheet === undefined || sheet === '') {
      return { ...importMeta(rec), sheets: sheets.map((s, i) => ({ index: i, name: s.name, hidden: s.hidden, rows: s.rows.length, preview: s.rows.slice(0, 6) })) }
    }
    const s = pickSheet(sheets, sheet)
    const size = Math.min(Number(limit) || 300, 1000)
    return { ...importMeta(rec), sheet: s.name, offset: start, total_rows: s.rows.length, rows: s.rows.slice(start, start + size), more: start + size < s.rows.length }
  }

  updateImport(id, { status, notes, result } = {}) {
    const STATUSES = ['parsed', 'queued', 'done', 'dismissed']
    if (status !== undefined && !STATUSES.includes(status)) fail(`status must be one of: ${STATUSES.join(', ')}`)
    if (notes !== undefined && (typeof notes !== 'string' || notes.length > MAX_TEXT)) fail(`notes must be text of at most ${MAX_TEXT} characters`)
    if (result !== undefined && result !== null) {
      if (typeof result !== 'object' || Array.isArray(result)) fail('result must be an object such as {"policies": ["POL-…"], "framework": "key"}')
      if (result.policies !== undefined && (!Array.isArray(result.policies) || result.policies.some(x => typeof x !== 'string'))) fail('result.policies must be a list of policy ids')
      if (result.framework !== undefined && typeof result.framework !== 'string') fail('result.framework must be a framework key')
    }
    return this.update(d => {
      const rec = d.imports.find(x => x.id === id)
      if (!rec) fail(`No import with id ${id}`)
      if (status !== undefined) rec.status = status
      if (notes !== undefined) rec.notes = notes
      if (result !== undefined) rec.result = result && { ...(result.policies && { policies: result.policies }), ...(result.framework && { framework: result.framework }) }
      rec.updated_at = new Date().toISOString()
      logActivity(d, status ? `import ${status}` : 'updated', 'imports', rec.id, rec.file_name)
      return importMeta(rec)
    })
  }

  deleteImport(id) {
    return this.update(d => {
      const i = d.imports.findIndex(x => x.id === id)
      if (i < 0) fail(`No import with id ${id}`)
      const [removed] = d.imports.splice(i, 1)
      logActivity(d, 'deleted', 'imports', id, removed.file_name)
      return { deleted: id }
    })
  }

  // Word file, or one sheet rendered as a table, -> a draft in the policy library.
  importToPolicy(id, { title, type = 'policy', sheet, owner } = {}) {
    const rec = this.getImport(id)
    const docTitle = String(title ?? '').trim() || rec.title
    const body = rec.kind === 'docx' ? rec.content.markdown : sheetToMarkdown(pickSheet(rec.content.sheets, sheet ?? 0), { title: docTitle })
    const policy = this.createRecord('policies', {
      title: docTitle,
      type,
      owner,
      status: 'draft',
      body,
      source_file: rec.file_name,
      change_note: `Imported from ${rec.file_name}`,
    })
    this.updateImport(id, { status: 'done', result: { policies: [...(rec.result?.policies ?? []), policy.id] } })
    return policy
  }

  // One sheet -> a custom control framework, using the chosen columns.
  importToFramework(id, { sheet = 0, key, name, id_column, title_column, description_column, domain_column, header = true } = {}) {
    const rec = this.getImport(id)
    if (rec.kind === 'docx') fail('Only Excel or CSV imports can become a framework')
    const s = pickSheet(rec.content.sheets, sheet)
    const col = (v, label, required) => {
      if (v === undefined || v === null || v === '') { if (required) fail(`${label} is required`); return -1 }
      const n = Number(v)
      if (!Number.isInteger(n) || n < 0 || n >= (s.rows[0]?.length ?? 0)) fail(`${label} must be a column number from 0 to ${(s.rows[0]?.length ?? 1) - 1}`)
      return n
    }
    const idCol = col(id_column, 'id_column', true)
    const titleCol = col(title_column, 'title_column', true)
    const descCol = col(description_column, 'description_column')
    const domCol = col(domain_column, 'domain_column')
    const rows = header ? s.rows.slice(1) : s.rows
    const controls = []
    let skipped = 0
    for (const r of rows) {
      const cid = (r[idCol] ?? '').trim()
      const ctitle = (r[titleCol] ?? '').trim()
      if (!cid || !ctitle) { skipped++; continue }
      controls.push({ id: cid, title: ctitle, description: descCol >= 0 ? r[descCol] : '', domains: domCol >= 0 ? matchDomains(r[domCol]) : [] })
    }
    const fw = this.createFramework({ key, name, source: `${rec.file_name} (${s.name})`, controls })
    this.updateImport(id, { status: 'done', result: { framework: fw.key } })
    return { ...fw, skipped_rows: skipped }
  }

  // ----- Custom frameworks -----

  createFramework({ key, replace = false, ...input } = {}) {
    const k = String(key ?? '').trim()
    const fw = validateFramework(k, input)
    return this.update(d => {
      if (Object.hasOwn(d.custom_frameworks, k) && !replace) fail(`Framework ${k} already exists. Pass replace: true to overwrite it.`)
      if (replace && d.custom_frameworks[k]) {
        // Keep control statuses only for controls that still exist.
        const ids = new Set(fw.controls.map(c => c.id))
        for (const cid of Object.keys(d.controls[k] ?? {})) if (!ids.has(cid)) delete d.controls[k][cid]
      }
      d.custom_frameworks[k] = fw
      logActivity(d, replace ? 'replaced' : 'created', 'frameworks', k, fw.name)
      return { key: k, name: fw.name, controls: fw.controls.length }
    })
  }

  deleteFramework(key) {
    return this.update(d => {
      if (Object.hasOwn(FRAMEWORKS, key)) fail(`${key} is a built-in framework and cannot be deleted`)
      if (!Object.hasOwn(d.custom_frameworks, key)) fail(`No custom framework ${key}`)
      const prefix = `${key}:`
      const users = [
        ...d.risks.filter(r => r.controls?.some(c => String(c).startsWith(prefix))).map(r => r.id),
        ...d.policies.filter(r => r.controls?.some(c => c.startsWith(prefix))).map(r => r.id),
        ...d.findings.filter(r => r.control?.some(c => c.startsWith(prefix))).map(r => r.id),
      ]
      if (users.length) fail(`${key} is still referenced by ${users.join(', ')}. Remove those control links first.`)
      const { name } = d.custom_frameworks[key]
      delete d.custom_frameworks[key]
      delete d.controls[key]
      logActivity(d, 'deleted', 'frameworks', key, name)
      return { deleted: key }
    })
  }

  // ----- Reporting -----

  heatmap() {
    const grid = Array.from({ length: 5 }, () => Array(5).fill(0))
    for (const r of this.listRisks()) if (r.status !== 'closed') grid[5 - r.impact][r.likelihood - 1]++
    return grid
  }

  report({ framework } = {}) {
    const risks = this.listRisks().filter(r => r.status !== 'closed')
    const byRating = Object.fromEntries(['critical', 'high', 'medium', 'low'].map(k => [k, risks.filter(r => r.rating === k).length]))
    const vendors = this.listVendors()
    const lines = [
      '# Noetix GRC — Executive Security Posture Report',
      '',
      `_Generated ${new Date().toISOString().slice(0, 10)}_`,
      '',
      '## Risk summary',
      '',
      `Open risks: **${risks.length}** — critical ${byRating.critical}, high ${byRating.high}, medium ${byRating.medium}, low ${byRating.low}`,
      '',
      '### Heatmap (impact ↓, likelihood →)',
      '',
      '| Impact \\ Likelihood | 1 | 2 | 3 | 4 | 5 |',
      '|---|---|---|---|---|---|',
      ...this.heatmap().map((row, i) => `| ${5 - i} | ${row.join(' | ')} |`),
      '',
      '### Top risks',
      '',
    ]
    if (risks.length) {
      lines.push('| ID | Risk | Score | Rating | Owner | Treatment |', '|---|---|---|---|---|---|')
      for (const r of risks.slice(0, 10)) {
        lines.push(`| ${r.id} | ${esc(r.title)} | ${r.score} | ${r.rating} | ${esc(r.owner)} | ${r.treatment} |`)
      }
    } else {
      lines.push('No open risks recorded.')
    }

    const fws = framework ? [framework] : Object.keys(this.load().controls)
    if (fws.length) {
      lines.push('', '## Control coverage', '')
      for (const key of fws) {
        const gap = this.gapAssessment(key)
        lines.push(`### ${gap.name} — ${gap.coverage}%`, '')
        lines.push(
          `Implemented ${gap.counts.implemented}, partial ${gap.counts.partial}, not started ${gap.counts.not_started}, N/A ${gap.counts.not_applicable}`,
          '',
        )
        const weakest = gap.domains.slice(0, 3)
        if (weakest.length) lines.push(`Weakest domains: ${weakest.map(x => `${x.label} (${x.coverage}%)`).join(', ')}`, '')
      }
    }

    lines.push('## Third parties', '')
    lines.push(
      vendors.length
        ? `Vendors: **${vendors.length}** — tier 1: ${vendors.filter(v => v.tier === 1).length}, tier 2: ${vendors.filter(v => v.tier === 2).length}, tier 3: ${vendors.filter(v => v.tier === 3).length}`
        : 'No vendors recorded.',
    )

    const bySeverity = list => ['critical', 'high', 'medium', 'low'].map(s => `${s} ${list.filter(r => (r.severity ?? r.priority) === s).length}`).join(', ')
    const incidents = this.listRecords('incidents', { open: true })
    if (this.listRecords('incidents').length) {
      lines.push('', '## Incidents', '', `Open incidents: **${incidents.length}** — ${bySeverity(incidents)}`)
      const notify = incidents.filter(r => r.notifiable)
      if (notify.length) lines.push('', `Notifiable incidents open: ${notify.map(r => `${esc(r.title)} (due ${r.notify_by ?? 'date not set'})`).join('; ')}`)
    }
    const actions = this.listRecords('actions', { open: true })
    if (this.listRecords('actions').length) {
      lines.push('', '## Remediation actions', '', `Open: **${actions.length}**, overdue: **${actions.filter(r => r.overdue).length}** — ${bySeverity(actions)}`)
    }
    const policies = this.listRecords('policies')
    if (policies.length) {
      lines.push('', '## Policies', '', `Approved: ${policies.filter(p => p.status === 'approved').length} of ${policies.length}; review overdue: ${policies.filter(p => p.overdue).length}`)
    }
    const findings = this.listRecords('findings', { open: true })
    if (this.listRecords('findings').length) {
      lines.push('', '## Audit findings', '', `Open findings: **${findings.length}** — ${bySeverity(findings)}`)
    }
    return lines.join('\n')
  }
}

// ---------- Import and framework helpers ----------

function importMeta({ content, ...meta }) {
  return meta
}

const count = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`

function importSummary(parsed) {
  if (parsed.kind === 'docx') {
    const s = parsed.stats
    const parts = [count(wordCount(parsed.markdown), 'word'), count(s.headings, 'heading'), count(s.tables, 'table')]
    if (s.images) parts.push(`${count(s.images, 'image')} not imported`)
    if (s.truncated) parts.push('truncated')
    return parts.join(', ')
  }
  const rows = parsed.sheets.reduce((n, s) => n + s.rows.length, 0)
  return `${count(parsed.sheets.length, 'sheet')}, ${count(rows, 'row')}${parsed.sheets.some(s => s.truncated) ? ' (truncated)' : ''}`
}

function pickSheet(sheets, sheet) {
  const s = typeof sheet === 'number' || /^\d+$/.test(String(sheet)) ? sheets[Number(sheet)] : sheets.find(x => x.name === sheet)
  if (!s) fail(`No sheet "${sheet}". Sheets: ${sheets.map((x, i) => `${i}: ${x.name}`).join(', ')}`)
  return s
}

const DOMAIN_LOOKUP = Object.fromEntries(Object.entries(DOMAINS).flatMap(([k, label]) => [[k, k], [label.toLowerCase(), k]]))

function matchDomains(value) {
  return [...new Set(String(value ?? '').split(/[,;/]/).map(v => DOMAIN_LOOKUP[v.trim().toLowerCase()]).filter(Boolean))]
}

const FW_KEY = /^[a-z0-9][a-z0-9-]{1,39}$/

function validateFramework(key, input) {
  if (!FW_KEY.test(key)) fail('key must be 2–40 lowercase letters, digits or hyphens, e.g. acme-security-standard')
  if (Object.hasOwn(FRAMEWORKS, key)) fail(`${key} is a built-in framework; choose another key`)
  if (!input || typeof input !== 'object') fail(`Framework ${key} must be an object`)
  const name = String(input.name ?? '').trim()
  if (!name || name.length > MAX_STRING) fail(`name is required (at most ${MAX_STRING} characters)`)
  if (!Array.isArray(input.controls) || !input.controls.length) fail('controls must be a non-empty list')
  if (input.controls.length > MAX_FRAMEWORK_CONTROLS) fail(`A framework can have at most ${MAX_FRAMEWORK_CONTROLS} controls`)
  const seen = new Set()
  const controls = input.controls.map((c, n) => {
    const id = String(c?.id ?? '').trim()
    let title = String(c?.title ?? '').replace(/\s+/g, ' ').trim()
    let description = String(c?.description ?? '').trim()
    if (!id || id.length > 60) fail(`Control ${n + 1}: id is required (at most 60 characters)`)
    if (id.includes(':')) fail(`Control ${id}: ids cannot contain ":"`)
    if (!title) fail(`Control ${id}: title is required`)
    if (seen.has(id.toLowerCase())) fail(`Control id ${id} appears more than once`)
    seen.add(id.toLowerCase())
    if (title.length > MAX_STRING) {
      if (!description) description = title
      title = `${title.slice(0, MAX_STRING - 1)}…`
    }
    if (description.length > MAX_TEXT) description = `${description.slice(0, MAX_TEXT - 1)}…`
    const domains = c?.domains === undefined ? [] : c.domains
    if (!Array.isArray(domains) || domains.some(x => !DOMAINS[x])) fail(`Control ${id}: domains must be from: ${Object.keys(DOMAINS).join(', ')}`)
    return { id, title, ...(description && { description }), domains: [...new Set(domains)] }
  })
  return {
    name,
    level: String(input.level ?? 'control').slice(0, 40),
    ...(input.description && { description: String(input.description).slice(0, MAX_TEXT) }),
    source: String(input.source ?? '').slice(0, MAX_STRING),
    custom: true,
    created_at: input.created_at ?? new Date().toISOString(),
    controls,
  }
}

function buildRecord(m, module, input, prev, data) {
  const now = new Date().toISOString()
  const rec = prev ? { ...prev } : { id: `${m.prefix}-${randomUUID().slice(0, 8)}`, created_at: now }
  for (const [key, spec] of Object.entries(m.fields)) {
    if (!Object.hasOwn(input, key)) {
      if (!prev && spec.default !== undefined) rec[key] = fieldDefault(spec)
      continue
    }
    const value = coerceField(key, spec, input[key], data)
    if (value === undefined) {
      if (!prev && spec.default !== undefined) rec[key] = fieldDefault(spec)
      else delete rec[key]
    } else rec[key] = value
  }
  for (const [key, spec] of Object.entries(m.fields)) {
    if (spec.required && rec[key] === undefined) fail(`${key} is required`)
  }
  DERIVE[module]?.(rec, prev, input, data)
  rec.updated_at = now
  return rec
}

function decorate(m, rec) {
  const due = activeDue(m, rec)
  return { ...rec, overdue: Boolean(due && due < today()) }
}

function recordTitle(rec) {
  return rec.title ?? rec.name ?? rec.id
}

function validateRiskEnums(risk) {
  if (!TREATMENTS.includes(risk.treatment)) fail(`treatment must be one of: ${TREATMENTS.join(', ')}`)
  if (!RISK_STATUSES.includes(risk.status)) fail(`status must be one of: ${RISK_STATUSES.join(', ')}`)
  if (!Array.isArray(risk.controls)) fail('controls must be an array of control references')
}

function applyResidual(risk, input) {
  if (input.residual_likelihood === undefined && input.residual_impact === undefined) return
  const l = input.residual_likelihood ?? risk.residual?.likelihood ?? risk.likelihood
  const i = input.residual_impact ?? risk.residual?.impact ?? risk.impact
  risk.residual = { likelihood: intInRange(l, 'residual_likelihood'), impact: intInRange(i, 'residual_impact'), ...scoreRisk(l, i) }
}

function pct(value, total) {
  return total ? Math.round((value / total) * 100) : 0
}

function esc(text) {
  return String(text).replace(/\|/g, '\\|').replace(/\n/g, ' ')
}
