import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, beforeEach, describe, test } from 'node:test'
import { FRAMEWORKS } from '../server/data/frameworks.mjs'
import { MODULES } from '../server/data/modules.mjs'
import { createHandler } from '../server/index.mjs'
import { GrcError, GrcStore, parseControlRef, today } from '../server/lib/grc.mjs'

const dirs = []
const freshStore = () => {
  const dir = mkdtempSync(join(tmpdir(), 'noetix-grc-mod-'))
  dirs.push(dir)
  return new GrcStore(dir)
}
after(() => dirs.forEach(d => rmSync(d, { recursive: true, force: true })))

describe('EU and payments frameworks', () => {
  test('NIS2, DORA and PCI DSS are loaded', () => {
    assert.equal(FRAMEWORKS['nis2'].controls.length, 12)
    assert.equal(FRAMEWORKS['dora'].controls.length, 20)
    assert.equal(FRAMEWORKS['pci-dss-4'].controls.length, 12)
  })

  test('control references are validated and normalised', () => {
    assert.equal(parseControlRef('nis2:21.2(J)'), 'nis2:21.2(j)')
    assert.equal(parseControlRef('pci-dss-4:req 8'), 'pci-dss-4:Req 8')
    assert.throws(() => parseControlRef('8.5'), GrcError)
    assert.throws(() => parseControlRef('iso-27001-2022:9.9'), GrcError)
  })
})

describe('record modules', () => {
  let store
  beforeEach(() => {
    store = freshStore()
  })

  test('every module can create a record with only its required fields', () => {
    const minimal = { assets: { name: 'CRM' }, vendors: { name: 'Acme', criticality: 2, data_access: 'internal' } }
    for (const [key, m] of Object.entries(MODULES)) {
      const input = minimal[key] ?? { title: `Test ${m.singular}`, name: `Test ${m.singular}` }
      const rec = store.createRecord(key, input)
      assert.match(rec.id, new RegExp(`^${m.prefix}-`), key)
      assert.equal(store.listRecords(key).length, 1, key)
    }
  })

  test('applies defaults and validates field types', () => {
    const inc = store.createRecord('incidents', { title: 'Phishing wave' })
    assert.equal(inc.severity, 'medium')
    assert.equal(inc.detected_on, today())
    assert.throws(() => store.createRecord('incidents', { title: 'x', severity: 'extreme' }), /severity must be one of/)
    assert.throws(() => store.createRecord('actions', { title: 'x', due_date: '31/12/2026' }), /YYYY-MM-DD/)
    assert.throws(() => store.createRecord('assets', { criticality: 2 }), /name is required/)
    assert.throws(() => store.createRecord('incidents', { title: 'x', notifiable: 'yes' }), /true or false/)
    assert.throws(() => store.createRecord('assets', { name: 'x'.repeat(301) }), /at most 300/)
  })

  test('ignores unknown and prototype-polluting fields', () => {
    const rec = store.createRecord('assets', JSON.parse('{"name":"CRM","__proto__":{"polluted":true},"evil":1}'))
    assert.equal(rec.evil, undefined)
    assert.equal({}.polluted, undefined)
  })

  test('updates merge, and an empty string clears an optional field', () => {
    const a = store.createRecord('assets', { name: 'CRM', location: 'AWS eu-west-1' })
    const u = store.updateRecord('assets', a.id, { location: '', criticality: 3 })
    assert.equal(u.location, undefined)
    assert.equal(u.criticality, 3)
    assert.equal(u.name, 'CRM')
    assert.throws(() => store.updateRecord('assets', a.id, { name: '' }), /name is required/)
    assert.throws(() => store.updateRecord('assets', 'A-missing', {}), /No asset/)
  })

  test('vendor tier is recalculated on update', () => {
    const v = store.createRecord('vendors', { name: 'Payroll', criticality: 1, data_access: 'none' })
    assert.equal(v.tier, 3)
    assert.equal(store.updateRecord('vendors', v.id, { criticality: 3, data_access: 'restricted' }).tier, 1)
  })

  test('incident timeline records status changes and notes', () => {
    const inc = store.createRecord('incidents', { title: 'Ransomware' })
    const u = store.updateRecord('incidents', inc.id, { status: 'contained', note: 'Isolated FS01' })
    assert.deepEqual(u.timeline.map(t => t.note), ['Incident recorded (detected)', 'Status changed: detected → contained', 'Isolated FS01'])
  })

  test('policy review defaults to one year after approval', () => {
    const p = store.createRecord('policies', { title: 'Access control', approved_on: '2026-03-01', controls: ['iso-27001-2022:5.15'] })
    assert.equal(p.review_due, '2027-03-01')
    assert.deepEqual(p.controls, ['iso-27001-2022:5.15'])
  })

  test('findings must reference an existing audit, and audits with findings cannot be deleted', () => {
    assert.throws(() => store.createRecord('findings', { title: 'x', audit_id: 'AUD-nope' }), /no audit with id/)
    const audit = store.createRecord('audits', { name: 'ISO surveillance' })
    const f = store.createRecord('findings', { title: 'No restore test', audit_id: audit.id })
    assert.throws(() => store.deleteRecord('audits', audit.id), /still linked/)
    store.deleteRecord('findings', f.id)
    assert.deepEqual(store.deleteRecord('audits', audit.id), { deleted: audit.id })
  })

  test('risks can be deleted too', () => {
    const r = store.addRisk({ title: 'x', likelihood: 1, impact: 1 })
    store.deleteRecord('risks', r.id)
    assert.equal(store.listRisks().length, 0)
  })

  test('overdue flags respect finished statuses', () => {
    const a = store.createRecord('actions', { title: 'Old', due_date: '2000-01-01' })
    assert.equal(store.getRecord('actions', a.id).overdue, true)
    store.updateRecord('actions', a.id, { status: 'done' })
    assert.equal(store.getRecord('actions', a.id).overdue, false)
    store.createRecord('audits', { name: 'Last year', start_date: '2000-01-01', status: 'fieldwork' })
    assert.equal(store.listRecords('audits', { overdue: true }).length, 0)
  })

  test('calendar merges due dates from every module', () => {
    store.addRisk({ title: 'Risk', likelihood: 2, impact: 2, due_date: '2000-01-01' })
    store.createRecord('actions', { title: 'Action', due_date: '2000-01-02' })
    store.createRecord('policies', { title: 'Old policy', approved_on: '2000-01-01' })
    store.createRecord('actions', { title: 'Far future', due_date: '2999-01-01' })
    const cal = store.calendar({ days: 30 })
    assert.deepEqual(cal.map(x => x.title), ['Risk', 'Action', 'Old policy'])
    assert.ok(cal.every(x => x.overdue))
  })

  test('activity log records changes, newest first', () => {
    const a = store.createRecord('assets', { name: 'CRM' })
    store.deleteRecord('assets', a.id)
    assert.deepEqual(store.activity().map(x => x.action), ['deleted', 'created'])
  })

  test('export and import round trip, with validation', () => {
    store.createRecord('assets', { name: 'CRM' })
    store.addRisk({ title: 'Risk', likelihood: 2, impact: 2 })
    const backup = store.exportRegister()
    const other = freshStore()
    other.importRegister(backup)
    assert.equal(other.listRecords('assets').length, 1)
    assert.equal(other.listRisks().length, 1)
    assert.throws(() => other.importRegister({ version: 2 }), /version/)
    assert.throws(() => other.importRegister({ version: 1, assets: [{ name: 'no id' }] }), /records with ids/)
    assert.throws(() => other.importRegister({ version: 1, controls: { 'made-up': {} } }), /Unknown framework/)
  })

  test('report includes the new modules', () => {
    store.createRecord('incidents', { title: 'BEC', severity: 'high', notifiable: true, notify_by: '2026-12-20' })
    store.createRecord('actions', { title: 'Patch', due_date: '2000-01-01' })
    const md = store.report()
    assert.match(md, /## Incidents/)
    assert.match(md, /BEC \(due 2026-12-20\)/)
    assert.match(md, /overdue: \*\*1\*\*/)
  })
})

describe('generated MCP tools', () => {
  test('each module gets add, update and list tools that work', () => {
    const handle = createHandler(freshStore())
    const names = handle({ jsonrpc: '2.0', id: 1, method: 'tools/list' }).result.tools.map(t => t.name)
    for (const m of Object.values(MODULES)) {
      for (const verb of ['add', 'update', 'list']) assert.ok(names.includes(`grc_${m.singular}_${verb}`), `${m.singular}_${verb}`)
    }
    const call = (name, args) => handle({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name, arguments: args } }).result
    const inc = JSON.parse(call('grc_incident_add', { title: 'Lost laptop', category: 'lost-device' }).content[0].text)
    const upd = JSON.parse(call('grc_incident_update', { id: inc.id, status: 'closed', note: 'Device wiped' }).content[0].text)
    assert.equal(upd.timeline.length, 3)
    assert.equal(call('grc_policy_add', { title: 'x', controls: ['bogus'] }).isError, true)
    assert.equal(JSON.parse(call('grc_delete', { module: 'incidents', id: inc.id }).content[0].text).deleted, inc.id)
  })
})
