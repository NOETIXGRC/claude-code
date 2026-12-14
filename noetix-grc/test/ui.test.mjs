import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer, request } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, describe, test } from 'node:test'
import { GrcStore } from '../server/lib/grc.mjs'
import { createApp } from '../ui/server.mjs'

describe('web UI server', () => {
  const dir = mkdtempSync(join(tmpdir(), 'noetix-grc-ui-'))
  let server
  let base
  before(async () => {
    server = createServer()
    await new Promise(r => server.listen(0, '127.0.0.1', r))
    const { port } = server.address()
    server.on('request', createApp(new GrcStore(dir), { port }))
    base = `http://127.0.0.1:${port}`
  })
  after(() => {
    server.close()
    rmSync(dir, { recursive: true, force: true })
  })

  const json = (path, method, body) =>
    fetch(base + path, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })

  test('serves the app with a CSP', async () => {
    const res = await fetch(base)
    assert.equal(res.status, 200)
    assert.match(res.headers.get('content-security-policy'), /frame-ancestors 'none'/)
    assert.match(await res.text(), /Noetix GRC/)
  })

  test('risk create, patch and summary', async () => {
    const risk = await (await json('/api/risks', 'POST', { title: 'BEC', likelihood: 4, impact: 4 })).json()
    assert.equal(risk.rating, 'high')
    const patched = await (await json(`/api/risks/${risk.id}`, 'PATCH', { impact: 5 })).json()
    assert.equal(patched.score, 20)
    const summary = await (await fetch(`${base}/api/summary`)).json()
    assert.equal(summary.risks.by_rating.critical, 1)
    assert.equal(summary.frameworks.length, 5)
  })

  test('controls round trip', async () => {
    await json('/api/controls', 'POST', { framework: 'cis-v8', control_id: 'CIS 5', status: 'partial', evidence: 'IAM review' })
    const controls = await (await fetch(`${base}/api/controls?framework=cis-v8`)).json()
    assert.deepEqual(controls.find(c => c.id === 'CIS 5').evidence, ['IAM review'])
  })

  test('validation errors are 400 with a message', async () => {
    const res = await json('/api/risks', 'POST', { title: 'x', likelihood: 9, impact: 1 })
    assert.equal(res.status, 400)
    assert.match((await res.json()).error, /likelihood/)
  })

  test('rejects non-JSON writes, foreign hosts and unknown routes', async () => {
    const form = await fetch(`${base}/api/risks`, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: '{}' })
    assert.equal(form.status, 415)
    const rebind = await new Promise(resolve => request(`${base}/api/risks`, { headers: { Host: 'attacker.example' } }, resolve).end())
    assert.equal(rebind.statusCode, 421)
    assert.equal((await fetch(`${base}/api/nope`)).status, 404)
  })
})
