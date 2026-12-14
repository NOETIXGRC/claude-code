#!/usr/bin/env node
// Noetix GRC local web UI. Zero dependencies; shares the register with the MCP server.
//
// Security: binds to 127.0.0.1 only, rejects foreign Host headers (DNS rebinding),
// requires application/json on writes (blocks cross-site form posts), caps body size,
// and serves a strict CSP.

import { readFileSync, realpathSync } from 'node:fs'
import { createServer } from 'node:http'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { DOMAINS } from '../server/data/frameworks.mjs'
import { MODULES } from '../server/data/modules.mjs'
import { GrcError, GrcStore, listFrameworks } from '../server/lib/grc.mjs'

const MAX_BODY = 64 * 1024
const MAX_IMPORT = 5 * 1024 * 1024
const INDEX = fileURLToPath(new URL('./index.html', import.meta.url))

const SECURITY_HEADERS = {
  'Content-Security-Policy': "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Cache-Control': 'no-store',
}

class HttpError extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
  }
}

function readJson(req, limit = MAX_BODY) {
  if (!String(req.headers['content-type'] ?? '').startsWith('application/json')) {
    throw new HttpError(415, 'Content-Type must be application/json')
  }
  return new Promise((resolve, reject) => {
    let size = 0
    const chunks = []
    req.on('data', chunk => {
      size += chunk.length
      if (size > limit) {
        reject(new HttpError(413, 'Request body too large'))
        req.destroy()
      } else chunks.push(chunk)
    })
    req.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'))
      } catch {
        reject(new HttpError(400, 'Invalid JSON'))
      }
    })
    req.on('error', reject)
  })
}

export function createApp(store = new GrcStore(), { port } = {}) {
  // Handlers receive (body, params, query); params.a / params.b are the path segments after the resource.
  const routes = {
    'GET summary': () => store.summary(),
    'GET frameworks': () => ({ frameworks: listFrameworks(), domains: DOMAINS }),
    'GET modules': () => MODULES,
    'GET risks': () => store.listRisks(),
    'POST risks': body => store.addRisk(body),
    'PATCH risks': (body, p) => store.updateRisk(p.a, body),
    'GET controls': (_, __, q) => store.controlsWithStatus(q.get('framework')),
    'POST controls': body => store.setControlStatus(body),
    'GET gap': (_, __, q) => store.gapAssessment(q.get('framework')),
    'GET vendors': () => store.listVendors(),
    'POST vendors': body => store.addVendor(body),
    'GET records': (_, p, q) => store.listRecords(p.a, { status: q.get('status') || undefined, search: q.get('search') || undefined }),
    'POST records': (body, p) => store.createRecord(p.a, body),
    'PATCH records': (body, p) => store.updateRecord(p.a, p.b, body),
    'DELETE records': (_, p) => store.deleteRecord(p.a, p.b),
    'GET calendar': (_, __, q) => store.calendar({ days: Number(q.get('days') || 90) }),
    'GET activity': (_, __, q) => store.activity({ limit: Number(q.get('limit') || 100) }),
    'GET export': () => store.exportRegister(),
    'POST import': body => store.importRegister(body),
    'GET report': (_, __, q) => ({ markdown: store.report({ framework: q.get('framework') || undefined }) }),
  }
  const needsId = { PATCH: true, DELETE: true }

  const allowedHosts = new Set([`127.0.0.1:${port}`, `localhost:${port}`])

  return async function handler(req, res) {
    const send = (status, body, type = 'application/json; charset=utf-8') => {
      res.writeHead(status, { 'Content-Type': type, ...SECURITY_HEADERS })
      res.end(type.startsWith('application/json') ? JSON.stringify(body) : body)
    }

    try {
      if (port && !allowedHosts.has(req.headers.host)) throw new HttpError(421, 'Unexpected Host header')
      const url = new URL(req.url, 'http://localhost')

      if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/index.html')) {
        return send(200, readFileSync(INDEX, 'utf8'), 'text/html; charset=utf-8')
      }

      // /api/<resource>/<a>/<b>, e.g. /api/risks/R-1a2b or /api/records/assets/A-1a2b
      const [, api, resource, a, b] = url.pathname.split('/').map(decodeURIComponent)
      const route = api === 'api' && routes[`${req.method} ${resource}`]
      if (!route) throw new HttpError(404, 'Not found')
      if (needsId[req.method] && !(resource === 'records' ? b : a)) throw new HttpError(400, 'Missing id')

      const body = ['GET', 'DELETE'].includes(req.method) ? null : await readJson(req, resource === 'import' ? MAX_IMPORT : MAX_BODY)
      send(200, route(body, { a, b }, url.searchParams))
    } catch (err) {
      if (err instanceof GrcError) return send(400, { error: err.message })
      if (err instanceof HttpError) return send(err.status, { error: err.message })
      if (err instanceof URIError) return send(400, { error: 'Malformed URL' })
      process.stderr.write(`noetix-grc-ui: ${err.stack ?? err}\n`)
      send(500, { error: 'Internal error' })
    }
  }
}

function main() {
  const port = Number(process.env.NOETIX_GRC_PORT ?? 4317)
  const server = createServer(createApp(new GrcStore(), { port }))
  server.listen(port, '127.0.0.1', () => {
    process.stdout.write(`Noetix GRC UI running at http://localhost:${port}\n`)
  })
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) main()
