import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, beforeEach, describe, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { FRAMEWORKS } from '../server/data/frameworks.mjs'
import { createHandler } from '../server/index.mjs'
import { GrcError, GrcStore, crosswalk, rating, scoreRisk, vendorTier } from '../server/lib/grc.mjs'

const dirs = []
const freshStore = () => {
  const dir = mkdtempSync(join(tmpdir(), 'noetix-grc-'))
  dirs.push(dir)
  return new GrcStore(dir)
}
after(() => dirs.forEach(d => rmSync(d, { recursive: true, force: true })))

describe('framework library', () => {
  test('control counts match the published standards', () => {
    assert.equal(FRAMEWORKS['iso-27001-2022'].controls.length, 93)
    assert.equal(FRAMEWORKS['nist-csf-2'].controls.length, 22)
    assert.equal(FRAMEWORKS['soc2'].controls.length, 33)
    assert.equal(FRAMEWORKS['cis-v8'].controls.length, 18)
    assert.equal(FRAMEWORKS['essential-eight'].controls.length, 8)
  })

  test('control ids are unique within each framework', () => {
    for (const [key, fw] of Object.entries(FRAMEWORKS)) {
      const ids = fw.controls.map(x => x.id)
      assert.equal(new Set(ids).size, ids.length, key)
    }
  })

  test('crosswalk maps MFA to access controls elsewhere', () => {
    const cw = crosswalk('essential-eight', 'E8.7')
    assert.ok(cw.related['iso-27001-2022'].some(x => x.id === '8.5'))
    assert.ok(cw.related['nist-csf-2'].some(x => x.id === 'PR.AA'))
    assert.ok(!('essential-eight' in cw.related))
  })
})

describe('risk scoring', () => {
  test('ratings follow the 5x5 thresholds', () => {
    assert.deepEqual(scoreRisk(5, 5), { score: 25, rating: 'critical' })
    assert.deepEqual(scoreRisk(4, 3), { score: 12, rating: 'high' })
    assert.equal(rating(5), 'medium')
    assert.equal(rating(4), 'low')
  })

  test('rejects out-of-range input', () => {
    assert.throws(() => scoreRisk(0, 3), GrcError)
    assert.throws(() => scoreRisk(3, 6), GrcError)
    assert.throws(() => scoreRisk('2.5', 3), GrcError)
  })
})

describe('store', () => {
  let store
  beforeEach(() => {
    store = freshStore()
  })

  test('adds, updates and lists risks with residual scoring', () => {
    const r = store.addRisk({ title: 'Ransomware on file servers', likelihood: 4, impact: 5, residual_likelihood: 2 })
    assert.equal(r.score, 20)
    assert.equal(r.residual.score, 10)
    store.addRisk({ title: 'Lost laptop', likelihood: 3, impact: 2 })
    const updated = store.updateRisk(r.id, { impact: 3, status: 'in_treatment' })
    assert.equal(updated.score, 12)
    assert.deepEqual(store.listRisks().map(x => x.score), [12, 6])
    assert.equal(store.listRisks({ min_score: 10 }).length, 1)
  })

  test('rejects invalid enums and missing risks', () => {
    assert.throws(() => store.addRisk({ title: 'x', likelihood: 1, impact: 1, treatment: 'ignore' }), GrcError)
    assert.throws(() => store.updateRisk('R-missing', { impact: 2 }), GrcError)
  })

  test('register file is private', () => {
    store.addRisk({ title: 'x', likelihood: 1, impact: 1 })
    assert.equal(statSync(store.file).mode & 0o777, 0o600)
  })

  test('gap assessment weights partial controls and excludes N/A', () => {
    const fw = 'essential-eight'
    store.setControlStatus({ framework: fw, control_id: 'E8.7', status: 'implemented', evidence: 'IdP MFA policy' })
    store.setControlStatus({ framework: fw, control_id: 'e8.8', status: 'partial' })
    store.setControlStatus({ framework: fw, control_id: 'E8.3', status: 'not_applicable' })
    const gap = store.gapAssessment(fw)
    assert.equal(gap.coverage, Math.round((1.5 / 7) * 100))
    assert.equal(gap.gaps.length, 6)
    assert.equal(gap.counts.not_applicable, 1)
  })

  test('evidence accumulates across updates', () => {
    store.setControlStatus({ framework: 'soc2', control_id: 'CC6.1', status: 'partial', evidence: 'a' })
    const e = store.setControlStatus({ framework: 'soc2', control_id: 'CC6.1', status: 'implemented', evidence: 'b' })
    assert.deepEqual(e.evidence, ['a', 'b'])
  })

  test('vendor tiering', () => {
    assert.equal(vendorTier(3, 'restricted').tier, 1)
    assert.equal(vendorTier(2, 'internal').tier, 2)
    assert.equal(vendorTier(1, 'none').tier, 3)
    assert.equal(store.addVendor({ name: 'Payroll SaaS', criticality: 3, data_access: 'confidential' }).tier, 1)
  })

  test('report includes heatmap and coverage', () => {
    store.addRisk({ title: 'Phishing | BEC', likelihood: 4, impact: 4 })
    store.setControlStatus({ framework: 'cis-v8', control_id: 'CIS 14', status: 'implemented' })
    const md = store.report()
    assert.match(md, /Heatmap/)
    assert.match(md, /Phishing \\\| BEC/)
    assert.match(md, /CIS Critical Security Controls v8/)
  })
})

describe('MCP protocol', () => {
  test('handler: initialize, list, call, errors', () => {
    const handle = createHandler(freshStore())
    assert.equal(handle({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }).result.serverInfo.name, 'noetix-grc')
    assert.equal(handle({ jsonrpc: '2.0', method: 'notifications/initialized' }), null)
    assert.ok(handle({ jsonrpc: '2.0', id: 2, method: 'tools/list' }).result.tools.length >= 12)
    const bad = handle({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'grc_score_risk', arguments: { likelihood: 9, impact: 1 } } })
    assert.equal(bad.result.isError, true)
    assert.equal(handle({ jsonrpc: '2.0', id: 4, method: 'nope' }).error.code, -32601)
  })

  test('stdio server end to end', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'noetix-grc-'))
    dirs.push(dir)
    const server = fileURLToPath(new URL('../server/index.mjs', import.meta.url))
    const child = spawn(process.execPath, [server], { env: { ...process.env, NOETIX_GRC_DIR: dir } })
    const msgs = [
      { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } },
      { jsonrpc: '2.0', method: 'notifications/initialized' },
      { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'grc_risk_add', arguments: { title: 'Insider threat', likelihood: 2, impact: 4 } } },
    ]
    let out = ''
    child.stdout.on('data', d => {
      out += d
    })
    child.stdin.end(msgs.map(m => JSON.stringify(m)).join('\n') + '\n')
    await new Promise(r => child.on('close', r))
    const lines = out.trim().split('\n').map(l => JSON.parse(l))
    assert.equal(lines.length, 2)
    assert.equal(JSON.parse(lines[1].result.content[0].text).score, 8)
  })
})
