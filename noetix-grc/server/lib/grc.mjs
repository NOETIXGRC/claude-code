import { randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { DOMAINS, FRAMEWORKS } from '../data/frameworks.mjs'

export const CONTROL_STATUSES = ['not_started', 'partial', 'implemented', 'not_applicable']
export const RISK_STATUSES = ['open', 'in_treatment', 'accepted', 'closed']
export const TREATMENTS = ['mitigate', 'accept', 'transfer', 'avoid']
const STATUS_WEIGHT = { not_started: 0, partial: 0.5, implemented: 1 }

export class GrcError extends Error {}

function fail(message) {
  throw new GrcError(message)
}

// ---------- Frameworks ----------

export function getFramework(key) {
  const fw = FRAMEWORKS[key]
  if (!fw) fail(`Unknown framework "${key}". Use one of: ${Object.keys(FRAMEWORKS).join(', ')}`)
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
  return Object.entries(FRAMEWORKS).map(([key, fw]) => ({
    key,
    name: fw.name,
    level: fw.level,
    controls: fw.controls.length,
  }))
}

export function searchControls({ framework, domain, search } = {}) {
  const fw = getFramework(framework)
  if (domain && !DOMAINS[domain]) fail(`Unknown domain "${domain}". Use one of: ${Object.keys(DOMAINS).join(', ')}`)
  const q = search?.toLowerCase()
  return fw.controls.filter(
    x =>
      (!domain || x.domains.includes(domain)) &&
      (!q || x.id.toLowerCase().includes(q) || x.title.toLowerCase().includes(q)),
  )
}

// Related controls in other frameworks, ranked by number of shared domains.
export function crosswalk(frameworkKey, controlId, targets) {
  const source = findControl(frameworkKey, controlId)
  const targetKeys = targets?.length ? targets : Object.keys(FRAMEWORKS).filter(k => k !== frameworkKey)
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

// ---------- Store ----------

const emptyRegister = () => ({ version: 1, risks: [], controls: {}, vendors: [] })

export class GrcStore {
  constructor(dir = process.env.NOETIX_GRC_DIR || join(process.cwd(), '.noetix-grc')) {
    this.file = resolve(dir, 'register.json')
  }

  load() {
    try {
      return { ...emptyRegister(), ...JSON.parse(readFileSync(this.file, 'utf8')) }
    } catch (err) {
      if (err.code === 'ENOENT') return emptyRegister()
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
      return { framework, id: ctl.id, title: ctl.title, ...entry }
    })
  }

  controlsWithStatus(framework) {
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

  // ----- Vendors -----

  addVendor(input) {
    if (!input?.name?.trim()) fail('name is required')
    const vendor = {
      id: `V-${randomUUID().slice(0, 8)}`,
      name: input.name.trim(),
      service: input.service ?? '',
      criticality: input.criticality,
      data_access: input.data_access,
      certifications: input.certifications ?? [],
      contract_renewal: input.contract_renewal ?? null,
      ...vendorTier(input.criticality, input.data_access),
      created_at: new Date().toISOString(),
    }
    return this.update(d => {
      d.vendors.push(vendor)
      return vendor
    })
  }

  listVendors({ tier } = {}) {
    return this.load()
      .vendors.filter(v => !tier || v.tier === tier)
      .sort((a, b) => a.tier - b.tier)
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
    return lines.join('\n')
  }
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
