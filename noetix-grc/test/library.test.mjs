import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, beforeEach, describe, test } from 'node:test'
import { createHandler } from '../server/index.mjs'
import { GrcError, GrcStore } from '../server/lib/grc.mjs'
import { docxToMarkdown } from '../server/lib/office.mjs'
import { createApp } from '../ui/server.mjs'

const FX = new URL('./fixtures/', import.meta.url)
const fixture = name => readFileSync(new URL(name, FX))
const dirs = []
const tmp = () => { const d = mkdtempSync(join(tmpdir(), 'noetix-grc-lib-')); dirs.push(d); return d }
after(() => dirs.forEach(d => rmSync(d, { recursive: true, force: true })))

describe('policy library', () => {
  let store
  beforeEach(() => { store = new GrcStore(tmp()) })

  test('every body change is kept as a version; list hides the body but search finds it', () => {
    const p = store.createRecord('policies', { title: 'Backup Policy', body: '# Backup\n\nDaily backups.' })
    assert.equal(p.version, '0.1')
    assert.equal(p.words, 3)
    store.updateRecord('policies', p.id, { body: '# Backup\n\nHourly backups of crown jewels.', version: '0.2', change_note: 'Tighter RPO' })
    store.updateRecord('policies', p.id, { owner: 'IT' }) // no body change, no new version
    const full = store.getPolicy(p.id)
    assert.deepEqual(full.versions.map(v => [v.version, v.note]), [['0.2', 'Tighter RPO'], ['0.1', 'Created']])
    assert.equal(full.versions[0].body, undefined, 'version list carries metadata only')
    const listed = store.listRecords('policies')
    assert.equal(listed[0].body, undefined)
    assert.equal(store.listRecords('policies', { search: 'crown jewels' }).length, 1)
    assert.equal(store.listRecords('policies', { search: 'nothing like this' }).length, 0)
  })

  test('restore brings back an older body as a new version', () => {
    const p = store.createRecord('policies', { title: 'P', body: 'First text' })
    store.updateRecord('policies', p.id, { body: 'Second text' })
    const first = store.getPolicy(p.id).versions.at(-1)
    assert.equal(store.getPolicyVersion(p.id, first.id).body, 'First text')
    const restored = store.restorePolicyVersion(p.id, first.id)
    assert.equal(restored.body, 'First text')
    assert.match(store.getPolicy(p.id).versions[0].note, /^Restored the version saved/)
    assert.throws(() => store.getPolicyVersion(p.id, 'PV-nope'), GrcError)
  })

  test('history is capped at 30 versions per policy and removed with the policy', () => {
    const p = store.createRecord('policies', { title: 'P', body: 'v0' })
    const other = store.createRecord('policies', { title: 'Q', body: 'q' })
    for (let i = 1; i <= 35; i++) store.updateRecord('policies', p.id, { body: `v${i}` })
    const versions = store.getPolicy(p.id).versions
    assert.equal(versions.length, 30)
    assert.equal(store.getPolicyVersion(p.id, versions[0].id).body, 'v35')
    store.deleteRecord('policies', p.id)
    assert.deepEqual([...new Set(store.load().policy_versions.map(v => v.policy_id))], [other.id])
  })

  test('review date: a year after approval unless one is given', () => {
    const p = store.createRecord('policies', { title: 'P' })
    assert.equal(p.review_due, undefined, 'a draft has no review date until it is approved')
    const approved = store.updateRecord('policies', p.id, { status: 'approved', approved_on: '2026-03-01' })
    assert.equal(approved.review_due, '2027-03-01')
    const custom = store.updateRecord('policies', p.id, { approved_on: '2026-04-01', review_due: '2026-10-01' })
    assert.equal(custom.review_due, '2026-10-01')
  })

  test('body size is limited', () => {
    assert.throws(() => store.createRecord('policies', { title: 'Huge', body: 'x'.repeat(400001) }), /body/)
  })

  test('Word export: adds a title and document control line, and reads back', () => {
    const p = store.createRecord('policies', { title: 'Remote Work Policy', owner: 'CISO', body: '## Scope\n\nAll staff.' })
    const { file_name, buffer } = store.policyDocx(p.id)
    assert.equal(file_name, 'Remote-Work-Policy-v0.1.docx')
    const back = docxToMarkdown(buffer)
    assert.match(back.markdown, /^# Remote Work Policy\n\n\*Version 0\.1 · Owner: CISO · Status: draft\*\n\n## Scope\n\nAll staff\.$/)
    const titled = store.createRecord('policies', { title: 'X', body: '# Own Title\n\nText.' })
    assert.match(docxToMarkdown(store.policyDocx(titled.id).buffer).markdown, /^# Own Title\n\n\*Version 0\.1 · Owner: unassigned · Status: draft\*\n\nText\.$/)
  })
})

describe('imports', () => {
  let store
  beforeEach(() => { store = new GrcStore(tmp()) })

  test('Word file -> draft policy that remembers its source', () => {
    const imp = store.addImport({ file_name: 'C:\\Users\\me\\access-control-policy.docx', data: fixture('access-control-policy.docx') })
    assert.equal(imp.file_name, 'access-control-policy.docx', 'only the base name is kept')
    assert.equal(imp.kind, 'docx')
    assert.equal(imp.status, 'parsed')
    const page = store.readImport(imp.id, { offset: 10, limit: 50 })
    assert.equal(page.markdown.length, 50)
    assert.ok(page.more)
    const pol = store.importToPolicy(imp.id, { type: 'standard', owner: 'CISO' })
    assert.equal(pol.title, 'Access Control Policy')
    assert.equal(pol.status, 'draft')
    assert.equal(pol.source_file, 'access-control-policy.docx')
    assert.match(pol.body, /Multi-factor authentication/)
    assert.equal(store.getPolicy(pol.id).versions[0].note, 'Imported from access-control-policy.docx')
    const done = store.getImport(imp.id)
    assert.equal(done.status, 'done')
    assert.deepEqual(done.result, { policies: [pol.id] })
  })

  test('a sheet can become a table document', () => {
    const imp = store.addImport({ file_name: 'register.csv', data: fixture('register.csv') })
    const pol = store.importToPolicy(imp.id, { title: 'Policy register' })
    assert.match(pol.body, /^# Policy register\n\n\| Policy \| Owner \| Notes \|/)
  })

  test('Excel catalogue -> custom framework usable everywhere', () => {
    const imp = store.addImport({ file_name: 'control-standard.xlsx', data: fixture('control-standard.xlsx') })
    const overview = store.readImport(imp.id)
    assert.deepEqual(overview.sheets.map(s => [s.name, s.hidden]), [['Controls', false], ['Notes', true]])
    assert.equal(store.readImport(imp.id, { sheet: 'Controls', offset: 1, limit: 2 }).rows[0][0], 'ICS-01')
    const fw = store.importToFramework(imp.id, { key: 'acme-ics', name: 'ACME ICS', id_column: 0, title_column: 1, description_column: 2, domain_column: 3 })
    assert.deepEqual([fw.key, fw.controls, fw.skipped_rows], ['acme-ics', 5, 0])
    store.setControlStatus({ framework: 'acme-ics', control_id: 'ICS-02', status: 'implemented' })
    assert.equal(store.gapAssessment('acme-ics').coverage, 20)
    const pol = store.createRecord('policies', { title: 'Uses ICS', controls: ['acme-ics:ICS-02'] })
    assert.throws(() => store.deleteFramework('acme-ics'), /still referenced by/)
    store.deleteRecord('policies', pol.id)
    assert.deepEqual(store.deleteFramework('acme-ics'), { deleted: 'acme-ics' })
    assert.throws(() => store.setControlStatus({ framework: 'acme-ics', control_id: 'ICS-02', status: 'partial' }), GrcError)
  })

  test('framework validation', () => {
    const c = [{ id: 'A-1', title: 'One' }]
    assert.throws(() => store.createFramework({ key: 'iso-27001-2022', name: 'x', controls: c }), /built-in/)
    assert.throws(() => store.createFramework({ key: 'Bad Key', name: 'x', controls: c }), /key/)
    assert.throws(() => store.createFramework({ key: 'dup', name: 'x', controls: [...c, ...c] }), /A-1/)
    assert.throws(() => store.createFramework({ key: 'colon', name: 'x', controls: [{ id: 'A:1', title: 'x' }] }), /:/)
    const long = store.createFramework({ key: 'long', name: 'Long', controls: [{ id: 'L1', title: 'y'.repeat(400), domains: ['access'] }] })
    assert.equal(long.controls, 1)
    const ctl = store.controlsWithStatus('long')[0]
    assert.ok(ctl.title.length <= 300)
    assert.equal(ctl.description.length, 400)
    assert.throws(() => store.createFramework({ key: 'long', name: 'Again', controls: c }), /already exists/)
    assert.equal(store.createFramework({ key: 'long', name: 'Again', controls: c, replace: true }).controls, 1)
    assert.throws(() => store.deleteFramework('iso-27001-2022'), /built-in/)
  })

  test('backups carry custom frameworks, versions and imports', () => {
    store.createFramework({ key: 'mine', name: 'Mine', controls: [{ id: 'M1', title: 'Do it' }] })
    store.setControlStatus({ framework: 'mine', control_id: 'M1', status: 'implemented' })
    const p = store.createRecord('policies', { title: 'P', body: 'a' })
    store.updateRecord('policies', p.id, { body: 'b' })
    store.addImport({ file_name: 'r.csv', data: fixture('register.csv') })
    const copy = new GrcStore(tmp())
    copy.importRegister(store.exportRegister())
    assert.equal(copy.gapAssessment('mine').coverage, 100)
    assert.equal(copy.getPolicy(p.id).versions.length, 2)
    assert.equal(copy.listImports().length, 1)
    const broken = store.exportRegister()
    broken.custom_frameworks.mine.controls.push({ id: 'M1', title: 'dup' })
    assert.throws(() => new GrcStore(tmp()).importRegister(broken), /M1/)
  })

  test('the queue is capped: oldest finished import makes room, otherwise refused', () => {
    const data = fixture('register.csv')
    const first = store.addImport({ file_name: 'first.csv', data })
    store.updateImport(first.id, { status: 'done' })
    for (let i = 0; i < 29; i++) store.addImport({ file_name: `f${i}.csv`, data })
    store.addImport({ file_name: 'thirty-first.csv', data })
    assert.equal(store.listImports().length, 30)
    assert.ok(!store.listImports().some(x => x.id === first.id))
    assert.throws(() => store.addImport({ file_name: 'one-too-many.csv', data }), /already 30 imports/)
  })

  test('status, notes and results are validated; summary counts the queue', () => {
    const imp = store.addImport({ file_name: 'r.csv', data: fixture('register.csv') })
    assert.throws(() => store.updateImport(imp.id, { status: 'whatever' }), /status/)
    assert.throws(() => store.updateImport(imp.id, { result: { policies: 'POL-1' } }), /policies/)
    store.updateImport(imp.id, { status: 'queued', notes: 'Make records' })
    assert.equal(store.summary().imports.queued, 1)
    assert.equal(store.listImports({ status: 'queued' }).length, 1)
    assert.throws(() => store.importToFramework(store.addImport({ file_name: 'a.docx', data: fixture('access-control-policy.docx') }).id, { key: 'x1', id_column: 0, title_column: 1 }), /Only Excel or CSV/)
    assert.throws(() => store.addImport({ file_name: 'bad.docx', data: Buffer.from('nope, plain text') }), GrcError)
    store.deleteImport(imp.id)
    assert.throws(() => store.getImport(imp.id), /No import/)
  })
})

describe('MCP library tools', () => {
  test('import a file, convert it, export to Word', () => {
    const dir = tmp()
    const handle = createHandler(new GrcStore(dir))
    const call = (name, args) => handle({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }).result
    const ok = (name, args) => { const r = call(name, args); assert.ok(!r.isError, r.content[0].text); return JSON.parse(r.content[0].text) }
    const names = handle({ jsonrpc: '2.0', id: 1, method: 'tools/list' }).result.tools.map(t => t.name)
    for (const n of ['grc_policy_get', 'grc_policy_restore', 'grc_policy_export_docx', 'grc_import_file', 'grc_import_list', 'grc_import_read', 'grc_import_to_policy', 'grc_import_to_framework', 'grc_import_update', 'grc_framework_create', 'grc_framework_delete']) assert.ok(names.includes(n), n)

    const imp = ok('grc_import_file', { path: new URL('access-control-policy.docx', FX).pathname })
    assert.equal(call('grc_import_file', { path: join(dir, 'missing.docx') }).isError, true)
    assert.equal(call('grc_import_file', { path: join(dir, 'notes.txt') }).isError, true)
    assert.equal(ok('grc_import_list', {}).length, 1)
    const pol = ok('grc_import_to_policy', { id: imp.id })
    assert.equal(ok('grc_policy_get', { id: pol.id }).versions.length, 1)

    const out = join(dir, 'out.docx')
    assert.equal(ok('grc_policy_export_docx', { id: pol.id, path: out }).written, out)
    assert.match(docxToMarkdown(readFileSync(out)).markdown, /Access Control Policy/)
    assert.match(call('grc_policy_export_docx', { id: pol.id, path: out }).content[0].text, /already exists/)
    ok('grc_policy_export_docx', { id: pol.id, path: out, overwrite: true })
    assert.equal(call('grc_policy_export_docx', { id: pol.id, path: join(dir, 'no-such-folder', 'x.docx') }).isError, true)
    assert.equal(call('grc_policy_export_docx', { id: pol.id, path: join(dir, 'x.sh') }).isError, true)
    assert.ok(!existsSync(join(dir, 'x.sh')))

    ok('grc_framework_create', { key: 'mini', name: 'Mini', controls: [{ id: 'M1', title: 'One', domains: ['access'] }] })
    assert.equal(ok('grc_framework_delete', { key: 'mini' }).deleted, 'mini')
  })
})

describe('web UI library routes', () => {
  let server, base
  before(async () => {
    server = createServer()
    await new Promise(r => server.listen(0, '127.0.0.1', r))
    const { port } = server.address()
    server.on('request', createApp(new GrcStore(tmp()), { port }))
    base = `http://127.0.0.1:${port}`
  })
  after(() => server.close())
  const json = (path, method, body) => fetch(base + path, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })

  test('serves the shared Markdown module', async () => {
    const res = await fetch(`${base}/lib/markdown.mjs`)
    assert.equal(res.status, 200)
    assert.match(res.headers.get('content-type'), /text\/javascript/)
    assert.match(await res.text(), /export function parseMarkdown/)
  })

  test('upload, convert, history and Word download', async () => {
    const data = fixture('access-control-policy.docx').toString('base64')
    const imp = await (await json('/api/imports', 'POST', { file_name: 'policy.docx', data })).json()
    assert.equal(imp.kind, 'docx')
    assert.equal((await (await fetch(`${base}/api/imports/${imp.id}`)).json()).content.headings.length > 0, true)
    const pol = await (await json(`/api/import-action/${imp.id}`, 'POST', { action: 'policy' })).json()
    await json(`/api/records/policies/${pol.id}`, 'PATCH', { body: 'Changed', change_note: 'Short' })
    const full = await (await fetch(`${base}/api/policy/${pol.id}`)).json()
    assert.deepEqual(full.versions.map(v => v.note), ['Short', 'Imported from policy.docx'])
    const old = await (await fetch(`${base}/api/policy-version/${pol.id}/${full.versions[1].id}`)).json()
    assert.match(old.body, /Multi-factor/)
    const restored = await (await json(`/api/policy-restore/${pol.id}/${full.versions[1].id}`, 'POST', {})).json()
    assert.match(restored.body, /Multi-factor/)

    const dl = await fetch(`${base}/api/policy-docx/${pol.id}`)
    assert.equal(dl.status, 200)
    assert.match(dl.headers.get('content-type'), /wordprocessingml/)
    assert.match(dl.headers.get('content-disposition'), /^attachment; filename="Access-Control-Policy-v0\.1\.docx"/)
    const buf = Buffer.from(await dl.arrayBuffer())
    assert.equal(buf.subarray(0, 2).toString(), 'PK')
    assert.match(docxToMarkdown(buf).markdown, /Multi-factor/)
  })

  test('import actions: framework, queue, dismiss, reopen, delete', async () => {
    const data = fixture('control-standard.xlsx').toString('base64')
    const imp = await (await json('/api/imports', 'POST', { file_name: 'c.xlsx', data })).json()
    const queued = await (await json(`/api/import-action/${imp.id}`, 'POST', { action: 'queue', notes: 'Build a framework' })).json()
    assert.equal(queued.status, 'queued')
    assert.equal((await (await json(`/api/import-action/${imp.id}`, 'POST', { action: 'dismiss' })).json()).status, 'dismissed')
    assert.equal((await (await json(`/api/import-action/${imp.id}`, 'POST', { action: 'reopen' })).json()).status, 'parsed')
    const fw = await (await json(`/api/import-action/${imp.id}`, 'POST', { action: 'framework', key: 'web-ics', name: 'Web ICS', id_column: 0, title_column: 1 })).json()
    assert.equal(fw.controls, 5)
    const fws = await (await fetch(`${base}/api/frameworks`)).json()
    assert.ok(fws.frameworks.some(f => f.key === 'web-ics' && f.custom))
    assert.equal((await fetch(`${base}/api/frameworks/web-ics`, { method: 'DELETE' })).status, 200)
    assert.equal((await fetch(`${base}/api/imports/${imp.id}`, { method: 'DELETE' })).status, 200)
  })

  test('bad uploads and actions are 400s', async () => {
    assert.equal((await json('/api/imports', 'POST', { file_name: 'x.docx', data: 'not base64!!' })).status, 400)
    const bad = await json('/api/imports', 'POST', { file_name: 'x.docx', data: Buffer.from('plain text').toString('base64') })
    assert.equal(bad.status, 400)
    assert.match((await bad.json()).error, /Unsupported file/)
    const imp = await (await json('/api/imports', 'POST', { file_name: 'r.csv', data: fixture('register.csv').toString('base64') })).json()
    const action = await json(`/api/import-action/${imp.id}`, 'POST', { action: 'constructor' })
    assert.equal(action.status, 400)
    assert.equal((await fetch(`${base}/api/frameworks/iso-27001-2022`, { method: 'DELETE' })).status, 400)
  })
})

describe('agent and command docs', () => {
  test('the importer agent and /grc-import command exist and name real tools', () => {
    const agent = readFileSync(new URL('../agents/policy-importer.md', import.meta.url), 'utf8')
    const cmd = readFileSync(new URL('../commands/grc-import.md', import.meta.url), 'utf8')
    const handle = createHandler(new GrcStore(tmp()))
    const names = new Set(handle({ jsonrpc: '2.0', id: 1, method: 'tools/list' }).result.tools.map(t => t.name))
    for (const used of new Set([...agent.matchAll(/\bgrc_[a-z_]+/g)].map(m => m[0]))) assert.ok(names.has(used), `${used} in policy-importer.md is not a tool`)
    assert.match(agent, /^---\nname: policy-importer\n/)
    assert.match(cmd, /policy-importer/)
  })
})

