// Zero-dependency readers for Word (.docx), Excel (.xlsx) and CSV, and a Word writer.
//
// Uploaded files are untrusted. The readers therefore:
// - cap entry count, per-entry and total unpacked size (zip bombs),
// - refuse encrypted and ZIP64 archives,
// - parse XML without DTDs or entity expansion (no XXE, no billion laughs) and cap nesting depth,
// - never touch the filesystem with names taken from the archive.

import { deflateRawSync, inflateRawSync } from 'node:zlib'
import { inlineText, normalizeInline, parseMarkdown, toMarkdown } from './markdown.mjs'

export class OfficeError extends Error {}
const fail = msg => { throw new OfficeError(msg) }

export const LIMITS = {
  file: 10 * 1024 * 1024, // uploaded file
  entries: 5000,
  entry: 40 * 1024 * 1024, // one unpacked part
  total: 120 * 1024 * 1024, // all unpacked parts read
  depth: 256, // XML nesting
  rows: 5000, // per sheet
  cols: 60,
  cell: 5000, // characters per cell
  markdown: 400_000, // characters of imported Markdown
}

// ---------- ZIP ----------

export function readZip(buf) {
  if (!Buffer.isBuffer(buf)) buf = Buffer.from(buf)
  if (buf.length < 22) fail('The file is not a valid Office document (too small)')
  let eocd = -1
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break }
  }
  if (eocd < 0) fail('The file is not a valid Office document (no ZIP directory). Old .doc and .xls files must be saved as .docx or .xlsx first.')
  const count = buf.readUInt16LE(eocd + 10)
  const cdOffset = buf.readUInt32LE(eocd + 16)
  if (count === 0xffff || cdOffset === 0xffffffff) fail('ZIP64 archives are not supported')
  if (count > LIMITS.entries) fail('The document has too many parts')
  const entries = new Map()
  let p = cdOffset
  for (let n = 0; n < count; n++) {
    if (p + 46 > buf.length || buf.readUInt32LE(p) !== 0x02014b50) fail('The document is damaged (bad ZIP directory)')
    const nameLen = buf.readUInt16LE(p + 28)
    const name = buf.toString('utf8', p + 46, p + 46 + nameLen)
    entries.set(name, {
      flags: buf.readUInt16LE(p + 8),
      method: buf.readUInt16LE(p + 10),
      csize: buf.readUInt32LE(p + 20),
      usize: buf.readUInt32LE(p + 24),
      offset: buf.readUInt32LE(p + 42),
    })
    p += 46 + nameLen + buf.readUInt16LE(p + 30) + buf.readUInt16LE(p + 32)
  }
  let total = 0
  return {
    names: [...entries.keys()],
    has: name => entries.has(name),
    read(name) {
      const e = entries.get(name)
      if (!e) return null
      if (e.flags & 1) fail('Password-protected documents are not supported. Remove the password and try again.')
      const lh = e.offset
      if (lh + 30 > buf.length || buf.readUInt32LE(lh) !== 0x04034b50) fail('The document is damaged (bad ZIP entry)')
      const start = lh + 30 + buf.readUInt16LE(lh + 26) + buf.readUInt16LE(lh + 28)
      if (start + e.csize > buf.length) fail('The document is damaged (truncated)')
      const data = buf.subarray(start, start + e.csize)
      let out
      if (e.method === 0) out = data
      else if (e.method === 8) {
        try {
          out = inflateRawSync(data, { maxOutputLength: LIMITS.entry })
        } catch (err) {
          fail(err.code === 'ERR_BUFFER_TOO_LARGE' || err instanceof RangeError ? 'The document unpacks to more than the allowed size' : 'The document is damaged (cannot unpack)')
        }
      } else fail(`Unsupported ZIP compression method ${e.method}`)
      total += out.length
      if (total > LIMITS.total) fail('The document unpacks to more than the allowed size')
      return out
    },
    text(name) {
      const b = this.read(name)
      return b && b.toString('utf8').replace(/^﻿/, '')
    },
  }
}

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c >>> 0
})

export function crc32(buf) {
  let c = 0xffffffff
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

export function writeZip(files) {
  const locals = []
  const central = []
  let offset = 0
  for (const [name, content] of files) {
    const raw = Buffer.isBuffer(content) ? content : Buffer.from(content, 'utf8')
    const data = deflateRawSync(raw)
    const nameBuf = Buffer.from(name, 'utf8')
    const crc = crc32(raw)
    const head = Buffer.alloc(30)
    head.writeUInt32LE(0x04034b50, 0)
    head.writeUInt16LE(20, 4)
    head.writeUInt16LE(0x0800, 6) // UTF-8 names
    head.writeUInt16LE(8, 8)
    head.writeUInt16LE(0, 10)
    head.writeUInt16LE(0x21, 12) // 1980-01-01
    head.writeUInt32LE(crc, 14)
    head.writeUInt32LE(data.length, 18)
    head.writeUInt32LE(raw.length, 22)
    head.writeUInt16LE(nameBuf.length, 26)
    locals.push(head, nameBuf, data)
    const cd = Buffer.alloc(46)
    cd.writeUInt32LE(0x02014b50, 0)
    cd.writeUInt16LE(20, 4)
    cd.writeUInt16LE(20, 6)
    cd.writeUInt16LE(0x0800, 8)
    cd.writeUInt16LE(8, 10)
    cd.writeUInt16LE(0, 12)
    cd.writeUInt16LE(0x21, 14)
    cd.writeUInt32LE(crc, 16)
    cd.writeUInt32LE(data.length, 20)
    cd.writeUInt32LE(raw.length, 24)
    cd.writeUInt16LE(nameBuf.length, 28)
    cd.writeUInt32LE(offset, 42)
    central.push(cd, nameBuf)
    offset += 30 + nameBuf.length + data.length
  }
  const cdSize = central.reduce((s, b) => s + b.length, 0)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(files.length, 8)
  end.writeUInt16LE(files.length, 10)
  end.writeUInt32LE(cdSize, 12)
  end.writeUInt32LE(offset, 16)
  return Buffer.concat([...locals, ...central, end])
}

// ---------- XML ----------

function decodeEntities(s) {
  return s.replace(/&(#x[0-9a-fA-F]+|#\d+|lt|gt|amp|quot|apos);/g, (m, e) => {
    if (e[0] === '#') {
      const cp = e[1] === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)
      return cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : ''
    }
    return { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" }[e]
  })
}

// A small non-validating parser producing {name, attrs, children} trees; text nodes are {text}.
export function parseXml(xml) {
  if (/<!DOCTYPE|<!ENTITY/i.test(xml)) fail('XML with a DOCTYPE is not supported')
  const root = { name: '#root', attrs: {}, children: [] }
  const stack = [root]
  const re = /<!\[CDATA\[([\s\S]*?)\]\]>|<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<(\/?)([A-Za-z_][\w:.-]*)((?:\s+[^\s=/>]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)|(<)/g
  let m
  while ((m = re.exec(xml))) {
    const top = stack.at(-1)
    if (m[1] !== undefined) top.children.push({ text: m[1] })
    else if (m[6] !== undefined) top.children.push({ text: decodeEntities(m[6]) })
    else if (m[7]) fail('The document is damaged (malformed XML)')
    else if (m[3]) {
      if (m[2]) {
        if (top.name !== m[3]) fail('The document is damaged (mismatched XML tags)')
        stack.pop()
      } else {
        const attrs = {}
        for (const a of m[4].matchAll(/([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) attrs[a[1]] = decodeEntities(a[2] ?? a[3])
        const node = { name: m[3], attrs, children: [] }
        top.children.push(node)
        if (!m[5]) {
          stack.push(node)
          if (stack.length > LIMITS.depth) fail('The document is nested too deeply')
        }
      }
    }
  }
  if (stack.length !== 1) fail('The document is damaged (unclosed XML tags)')
  return root
}

const kids = (node, name) => (node?.children ?? []).filter(c => c.name === name)
const kid = (node, name) => (node?.children ?? []).find(c => c.name === name)

function find(node, name) {
  for (const c of node?.children ?? []) {
    if (c.name === name) return c
    const f = c.name && find(c, name)
    if (f) return f
  }
  return null
}

function findAll(node, name, out = []) {
  for (const c of node?.children ?? []) {
    if (c.name === name) out.push(c)
    else if (c.name) findAll(c, name, out)
  }
  return out
}

function textOf(node, skip = new Set()) {
  let s = ''
  for (const c of node?.children ?? []) {
    if (c.text !== undefined) s += c.text
    else if (!skip.has(c.name)) s += textOf(c, skip)
  }
  return s
}

const xmlEscape = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')

// ---------- Word (.docx) -> Markdown ----------

const on = el => el && !['0', 'false', 'off'].includes(el.attrs['w:val'])

function readStyles(zip) {
  const styles = {}
  const xml = zip.text('word/styles.xml')
  if (!xml) return styles
  for (const s of findAll(parseXml(xml), 'w:style')) {
    const id = s.attrs['w:styleId']
    const name = (kid(s, 'w:name')?.attrs['w:val'] ?? id ?? '').toLowerCase()
    const outline = find(s, 'w:outlineLvl')?.attrs['w:val']
    styles[id] = { name, outline: outline !== undefined ? Number(outline) : undefined, basedOn: kid(s, 'w:basedOn')?.attrs['w:val'] }
  }
  return styles
}

function readNumbering(zip) {
  const xml = zip.text('word/numbering.xml')
  const formats = {}
  if (!xml) return formats
  const root = parseXml(xml)
  const abstract = {}
  for (const a of findAll(root, 'w:abstractNum')) {
    abstract[a.attrs['w:abstractNumId']] = Object.fromEntries(kids(a, 'w:lvl').map(l => [l.attrs['w:ilvl'], kid(l, 'w:numFmt')?.attrs['w:val'] ?? 'bullet']))
  }
  for (const n of findAll(root, 'w:num')) formats[n.attrs['w:numId']] = abstract[kid(n, 'w:abstractNumId')?.attrs['w:val']] ?? {}
  return formats
}

function headingLevel(styleId, pPr, styles) {
  let style = styles[styleId]
  for (let hops = 0; style && hops < 5; hops++) {
    const m = style.name.match(/^heading\s*(\d)$/)
    if (m) return Math.min(Number(m[1]), 6)
    if (style.name === 'title') return 1
    if (style.outline !== undefined && style.outline < 6) return style.outline + 1
    style = styles[style.basedOn]
  }
  const outline = kid(pPr, 'w:outlineLvl')?.attrs['w:val']
  if (outline !== undefined && Number(outline) < 6) return Number(outline) + 1
  return 0
}

// Paragraph runs -> inline nodes.
function runsOf(p) {
  const out = []
  const walk = node => {
    for (const c of node.children) {
      if (!c.name) continue
      if (['w:pPr', 'w:del', 'w:moveFrom', 'w:instrText', 'w:delText', 'w:fldChar', 'w:commentReference', 'w:footnoteReference', 'mc:Fallback'].includes(c.name)) continue
      if (c.name === 'w:hyperlink' && c.link) {
        out.push({ type: 'link', href: c.link, children: runsOf(c) })
      } else if (c.name === 'w:r') {
        const rPr = kid(c, 'w:rPr')
        const b = on(kid(rPr, 'w:b')), i = on(kid(rPr, 'w:i'))
        const mono = /^(consolas|courier|courier new|menlo|monaco|lucida console|source code pro)$/i.test(kid(rPr, 'w:rFonts')?.attrs['w:ascii'] ?? '')
        let text = ''
        for (const t of c.children) {
          if (t.name === 'w:t') text += textOf(t)
          else if (t.name === 'w:tab') text += ' '
          else if (t.name === 'w:br' || t.name === 'w:cr') text += ' '
          else if (t.name === 'w:noBreakHyphen') text += '-'
        }
        if (!text) continue
        let node = mono ? { type: 'code', text } : { type: 'text', text }
        if (i) node = { type: 'em', children: [node] }
        if (b) node = { type: 'strong', children: [node] }
        out.push(node)
      } else walk(c)
    }
  }
  walk(p)
  return normalizeInline(out)
}

export function docxToBlocks(buf) {
  const zip = readZip(buf)
  const docXml = zip.text('word/document.xml')
  if (!docXml) fail('This is not a Word document (word/document.xml is missing)')
  const styles = readStyles(zip)
  const numbering = readNumbering(zip)
  const links = {}
  const relsXml = zip.text('word/_rels/document.xml.rels')
  if (relsXml) for (const r of findAll(parseXml(relsXml), 'Relationship')) if (r.attrs.TargetMode === 'External') links[r.attrs.Id] = r.attrs.Target
  const body = find(parseXml(docXml), 'w:body')
  const stats = { paragraphs: 0, headings: 0, tables: 0, lists: 0, images: 0 }
  const blocks = []
  let list = null // { stack: [{ilvl, list}] }

  const resolveLinks = node => {
    for (const c of node.children ?? []) {
      if (c.name === 'w:hyperlink') {
        const href = links[c.attrs['r:id']]
        if (href && /^(https?:|mailto:)/i.test(href)) c.link = href
      }
      if (c.name) resolveLinks(c)
    }
  }
  resolveLinks(body)

  const inlineOf = p => {
    stats.images += findAll(p, 'w:drawing').length + findAll(p, 'w:pict').length
    return runsOf(p)
  }

  const listInfo = (pPr, styleName) => {
    const numPr = kid(pPr, 'w:numPr')
    if (numPr) {
      const numId = kid(numPr, 'w:numId')?.attrs['w:val']
      if (numId === '0') return null
      const ilvl = Number(kid(numPr, 'w:ilvl')?.attrs['w:val'] ?? 0)
      const fmt = numbering[numId]?.[String(ilvl)] ?? 'bullet'
      return { ilvl: Math.min(ilvl, 8), ordered: !['bullet', 'none'].includes(fmt), numId }
    }
    const m = styleName?.match(/^list (bullet|number)\s*(\d)?$/)
    return m ? { ilvl: m[2] ? Number(m[2]) - 1 : 0, ordered: m[1] === 'number' } : null
  }

  const addListItem = (info, inline) => {
    const root = list?.stack[0]
    if (root && info.ilvl <= root.ilvl && (info.ordered !== root.list.ordered || info.numId !== list.numId)) list = null
    if (!list) {
      list = { root: { type: 'list', ordered: info.ordered, items: [] }, numId: info.numId }
      list.stack = [{ ilvl: info.ilvl, list: list.root }]
      blocks.push(list.root)
      stats.lists++
    }
    while (list.stack.length > 1 && info.ilvl < list.stack.at(-1).ilvl) list.stack.pop()
    let top = list.stack.at(-1)
    if (info.ilvl > top.ilvl && top.list.items.length) {
      const parent = top.list.items.at(-1)
      parent.children ??= { type: 'list', ordered: info.ordered, items: [] }
      list.stack.push({ ilvl: info.ilvl, list: parent.children })
      top = list.stack.at(-1)
    }
    top.list.items.push({ inline, children: null })
  }

  const cellText = tc => {
    const parts = []
    for (const p of findAll(tc, 'w:p')) {
      const inline = inlineOf(p)
      if (inlineText(inline).trim()) parts.push(...(parts.length ? [{ type: 'text', text: ' ' }] : []), ...inline)
    }
    return normalizeInline(parts)
  }

  const table = tbl => {
    const rows = []
    for (const tr of kids(tbl, 'w:tr')) {
      const row = []
      for (const tc of kids(tr, 'w:tc')) {
        const tcPr = kid(tc, 'w:tcPr')
        const vMerge = kid(tcPr, 'w:vMerge')
        const span = Number(kid(tcPr, 'w:gridSpan')?.attrs['w:val'] ?? 1)
        row.push(vMerge && vMerge.attrs['w:val'] !== 'restart' ? [] : cellText(tc))
        for (let s = 1; s < Math.min(span, LIMITS.cols); s++) row.push([])
      }
      if (row.some(c => inlineText(c).trim())) rows.push(row)
    }
    if (!rows.length) return
    stats.tables++
    const unwrap = cell => (cell.length === 1 && cell[0].type === 'strong' ? cell[0].children : cell)
    const [header, ...rest] = rows.map((r, i) => (i === 0 ? r.map(unwrap) : r))
    blocks.push({ type: 'table', header, rows: rest })
  }

  const visit = container => {
    for (const node of container.children) {
      if (node.name === 'w:p') {
        const pPr = kid(node, 'w:pPr')
        const styleId = kid(pPr, 'w:pStyle')?.attrs['w:val']
        const inline = inlineOf(node)
        const text = inlineText(inline).trim()
        const info = listInfo(pPr, styles[styleId]?.name)
        if (info && text) { addListItem(info, inline); continue }
        if (!text) {
          if (find(pPr, 'w:pBdr') && blocks.at(-1)?.type !== 'hr') blocks.push({ type: 'hr' })
          if (list && !info) list = null
          continue
        }
        list = null
        if (/quote/.test(styles[styleId]?.name ?? '')) {
          stats.paragraphs++
          const last = blocks.at(-1)
          if (last?.type === 'quote') last.blocks.push({ type: 'para', inline })
          else blocks.push({ type: 'quote', blocks: [{ type: 'para', inline }] })
          continue
        }
        const level = headingLevel(styleId, pPr, styles)
        if (level) {
          stats.headings++
          blocks.push({ type: 'heading', level, inline: stripFormatting(inline) })
        } else {
          stats.paragraphs++
          blocks.push({ type: 'para', inline })
        }
      } else if (node.name === 'w:tbl') {
        list = null
        table(node)
      } else if (node.name === 'w:sdt') {
        const content = kid(node, 'w:sdtContent')
        if (content) visit(content)
      } else if (node.name && !['w:sectPr', 'w:bookmarkStart', 'w:bookmarkEnd'].includes(node.name) && node.children?.length) {
        visit(node)
      }
    }
  }
  visit(body)

  let title = ''
  const core = zip.text('docProps/core.xml')
  if (core) title = textOf(find(parseXml(core), 'dc:title')).trim()
  if (!title) title = inlineText(blocks.find(b => b.type === 'heading')?.inline ?? []).trim()
  return { title, blocks, stats }
}

const stripFormatting = inline => [{ type: 'text', text: inlineText(inline).trim() }]

export function docxToMarkdown(buf) {
  const { title, blocks, stats } = docxToBlocks(buf)
  let markdown = toMarkdown(blocks)
  const truncated = markdown.length > LIMITS.markdown
  if (truncated) markdown = markdown.slice(0, LIMITS.markdown)
  return {
    title,
    markdown,
    headings: blocks.filter(b => b.type === 'heading').map(b => ({ level: b.level, text: inlineText(b.inline) })).slice(0, 300),
    stats: { ...stats, characters: markdown.length, truncated },
  }
}

// ---------- Excel (.xlsx) and CSV -> rows ----------

const BUILTIN_DATE_FORMATS = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 45, 46, 47, 50, 51, 52, 53, 54, 55, 56, 57, 58])

function dateStyles(zip) {
  const xml = zip.text('xl/styles.xml')
  if (!xml) return new Set()
  const root = parseXml(xml)
  const custom = {}
  for (const f of findAll(find(root, 'numFmts'), 'numFmt')) custom[f.attrs.numFmtId] = f.attrs.formatCode ?? ''
  const isDateFmt = id => {
    if (BUILTIN_DATE_FORMATS.has(Number(id))) return true
    const code = (custom[id] ?? '').replace(/"[^"]*"|\[[^\]]*]|\\./g, '').toLowerCase()
    return /[dmy]/.test(code) && !/^general$/.test(code)
  }
  const out = new Set()
  kids(find(root, 'cellXfs'), 'xf').forEach((xf, i) => { if (isDateFmt(xf.attrs.numFmtId)) out.add(i) })
  return out
}

function excelDate(serial) {
  const n = Number(serial)
  if (!Number.isFinite(n) || n < 1 || n > 2958465) return String(serial)
  const ms = Math.round((n - 25569) * 86400000)
  const d = new Date(ms)
  const date = d.toISOString().slice(0, 10)
  return Number.isInteger(n) ? date : `${date} ${d.toISOString().slice(11, 16)}`
}

const colIndex = ref => {
  const letters = String(ref).match(/^[A-Z]+/i)?.[0].toUpperCase() ?? ''
  return [...letters].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1
}

const cleanCell = v => {
  const s = String(v ?? '').replace(/\r\n?/g, '\n').trim()
  return s.length > LIMITS.cell ? `${s.slice(0, LIMITS.cell)}…` : s
}

function trimGrid(rows) {
  const kept = rows.filter(r => r.some(c => c !== ''))
  const width = kept.reduce((w, r) => Math.max(w, r.reduce((last, c, i) => (c !== '' ? i + 1 : last), 0)), 0)
  return kept.map(r => Array.from({ length: width }, (_, i) => r[i] ?? ''))
}

export function xlsxToSheets(buf) {
  const zip = readZip(buf)
  const wbXml = zip.text('xl/workbook.xml')
  if (!wbXml) fail('This is not an Excel workbook (xl/workbook.xml is missing)')
  const rels = {}
  const relXml = zip.text('xl/_rels/workbook.xml.rels')
  if (relXml) for (const r of findAll(parseXml(relXml), 'Relationship')) rels[r.attrs.Id] = r.attrs.Target
  const shared = []
  const ssXml = zip.text('xl/sharedStrings.xml')
  if (ssXml) for (const si of kids(find(parseXml(ssXml), 'sst'), 'si')) shared.push(textOf(si, new Set(['rPh', 'phoneticPr'])))
  const dates = dateStyles(zip)

  const sheets = []
  for (const s of findAll(parseXml(wbXml), 'sheet')) {
    let target = rels[s.attrs['r:id']] ?? ''
    target = target.startsWith('/') ? target.slice(1) : `xl/${target}`
    const xml = zip.text(target.replace(/\/\.\//g, '/'))
    if (!xml) continue
    const data = find(parseXml(xml), 'sheetData')
    const rows = []
    let truncated = false
    for (const row of kids(data, 'row')) {
      if (rows.length >= LIMITS.rows) { truncated = true; break }
      const out = []
      let next = 0
      for (const c of kids(row, 'c')) {
        const col = c.attrs.r ? colIndex(c.attrs.r) : next
        next = col + 1
        if (col >= LIMITS.cols) { truncated = true; continue }
        const v = textOf(kid(c, 'v'))
        let value
        switch (c.attrs.t) {
          case 's': value = shared[Number(v)] ?? ''; break
          case 'inlineStr': value = textOf(kid(c, 'is'), new Set(['rPh'])); break
          case 'b': value = v === '1' ? 'TRUE' : 'FALSE'; break
          case 'str': case 'e': value = v; break
          default:
            if (v === '') value = ''
            else if (dates.has(Number(c.attrs.s ?? 0))) value = excelDate(v)
            else value = Number.isFinite(Number(v)) ? String(Number(Number(v).toPrecision(15))) : v
        }
        out[col] = cleanCell(value)
      }
      rows.push(Array.from({ length: out.length }, (_, i) => out[i] ?? ''))
    }
    sheets.push({ name: s.attrs.name ?? `Sheet ${sheets.length + 1}`, hidden: Boolean(s.attrs.state && s.attrs.state !== 'visible'), rows: trimGrid(rows), truncated })
  }
  if (!sheets.length) fail('The workbook has no readable sheets')
  return sheets
}

export function csvToSheets(text, name = 'Sheet 1') {
  text = String(text).replace(/^﻿/, '')
  const firstLine = text.split('\n', 1)[0]
  const delim = [';', '\t', ','].reduce((best, d) => (firstLine.split(d).length > firstLine.split(best).length ? d : best), ',')
  const rows = []
  let row = [], cell = '', quoted = false, truncated = false
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++ } else if (ch === '"') quoted = false
      else cell += ch
    } else if (ch === '"' && cell === '') quoted = true
    else if (ch === delim) { row.push(cleanCell(cell)); cell = '' }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++
      row.push(cleanCell(cell)); cell = ''
      rows.push(row.slice(0, LIMITS.cols)); row = []
      if (rows.length >= LIMITS.rows) { truncated = true; break }
    } else cell += ch
  }
  if (cell !== '' || row.length) { row.push(cleanCell(cell)); rows.push(row.slice(0, LIMITS.cols)) }
  return [{ name, hidden: false, rows: trimGrid(rows), truncated }]
}

// Detect the file type from its name and contents, then parse.
export function parseOfficeFile(fileName, buf) {
  if (!Buffer.isBuffer(buf)) buf = Buffer.from(buf)
  if (buf.length > LIMITS.file) fail(`The file is larger than ${LIMITS.file / 1024 / 1024} MB`)
  if (!buf.length) fail('The file is empty')
  const ext = String(fileName).toLowerCase().match(/\.([a-z0-9]+)$/)?.[1]
  const isZip = buf.readUInt32LE(0) === 0x04034b50
  if (ext === 'doc' || ext === 'xls' || (buf.readUInt32LE(0) === 0xe011cfd0)) fail('Old binary .doc and .xls files are not supported. Open the file and save it as .docx or .xlsx.')
  if ((ext === 'csv' || ext === 'txt') && !isZip) return { kind: 'csv', sheets: csvToSheets(buf.toString('utf8'), String(fileName).replace(/\.[^.]+$/, '')) }
  if (!isZip) fail('Unsupported file. Import a Word (.docx), Excel (.xlsx) or CSV file.')
  const zip = readZip(buf)
  if (zip.has('word/document.xml')) return { kind: 'docx', ...docxToMarkdown(buf) }
  if (zip.has('xl/workbook.xml')) return { kind: 'xlsx', sheets: xlsxToSheets(buf) }
  fail('Unsupported file. Import a Word (.docx), Excel (.xlsx) or CSV file.')
}

// Rows -> a Markdown table document (first row is the header).
export function sheetToMarkdown(sheet, { title } = {}) {
  const rows = sheet.rows
  if (!rows.length) return title ? `# ${title}` : ''
  const cell = v => [{ type: 'text', text: v }]
  const blocks = []
  if (title) blocks.push({ type: 'heading', level: 1, inline: cell(title) })
  blocks.push({ type: 'table', header: rows[0].map(cell), rows: rows.slice(1).map(r => r.map(cell)) })
  return toMarkdown(blocks)
}

// ---------- Markdown -> Word (.docx) ----------

function runsXml(inline, fmt = {}) {
  return inline.map(n => {
    switch (n.type) {
      case 'text': {
        const rPr = [fmt.b && '<w:b/>', fmt.i && '<w:i/>', fmt.code && '<w:rFonts w:ascii="Consolas" w:hAnsi="Consolas"/>', fmt.link && '<w:rStyle w:val="Hyperlink"/>'].filter(Boolean).join('')
        return `<w:r>${rPr ? `<w:rPr>${rPr}</w:rPr>` : ''}<w:t xml:space="preserve">${xmlEscape(n.text)}</w:t></w:r>`
      }
      case 'strong': return runsXml(n.children, { ...fmt, b: true })
      case 'em': return runsXml(n.children, { ...fmt, i: true })
      case 'code': return runsXml([{ type: 'text', text: n.text }], { ...fmt, code: true })
      case 'link': return `<w:hyperlink r:id="${fmt.addLink(n.href)}">${runsXml(n.children, { ...fmt, link: true })}</w:hyperlink>`
      default: return ''
    }
  }).join('')
}

const para = (inline, style, ctx, extra = '') =>
  `<w:p>${style || extra ? `<w:pPr>${style ? `<w:pStyle w:val="${style}"/>` : ''}${extra}</w:pPr>` : ''}${runsXml(inline, { addLink: ctx.addLink })}</w:p>`

export function markdownToDocx(markdown, { title = 'Policy', author = 'Noetix GRC' } = {}) {
  const blocks = parseMarkdown(markdown)
  const links = []
  const nums = [] // one numbering instance per list, so numbered lists restart at 1
  const ctx = { addLink: href => { links.push(href); return `rIdL${links.length}` } }

  const listXml = (list, ilvl, numId) => list.items.map(item =>
    para(item.inline, 'ListParagraph', ctx, `<w:numPr><w:ilvl w:val="${ilvl}"/><w:numId w:val="${numId}"/></w:numPr>`) +
    (item.children?.items?.length ? listXml(item.children, Math.min(ilvl + 1, 8), numId) : ''),
  ).join('')

  const blockXml = (b, quote = false) => {
    switch (b.type) {
      case 'heading': return para(b.inline, `Heading${Math.min(b.level, 4)}`, ctx)
      case 'para': return para(b.inline, quote ? 'Quote' : null, ctx)
      case 'hr': return '<w:p><w:pPr><w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="999999"/></w:pBdr></w:pPr></w:p>'
      case 'code': return b.text.split('\n').map(l => para([{ type: 'text', text: l || ' ' }], 'Code', ctx)).join('')
      case 'quote': return b.blocks.map(x => blockXml(x, true)).join('')
      case 'list': {
        nums.push(b.ordered ? 2 : 1)
        return listXml(b, 0, nums.length)
      }
      case 'table': {
        const width = Math.max(b.header.length, ...b.rows.map(r => r.length), 1)
        const row = (cells, header) => `<w:tr>${header ? '<w:trPr><w:tblHeader/></w:trPr>' : ''}${Array.from({ length: width }, (_, c) =>
          `<w:tc><w:tcPr><w:tcW w:w="0" w:type="auto"/>${header ? '<w:shd w:val="clear" w:color="auto" w:fill="E8ECF5"/>' : ''}</w:tcPr>${para(header ? [{ type: 'strong', children: cells[c] ?? [] }] : (cells[c] ?? []), null, ctx)}</w:tc>`).join('')}</w:tr>`
        return `<w:tbl><w:tblPr><w:tblStyle w:val="TableGrid"/><w:tblW w:w="5000" w:type="pct"/></w:tblPr><w:tblGrid>${'<w:gridCol/>'.repeat(width)}</w:tblGrid>${row(b.header, true)}${b.rows.map(r => row(r, false)).join('')}</w:tbl><w:p/>`
      }
      default: return ''
    }
  }

  const body = blocks.map(b => blockXml(b)).join('')
  const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"'
  const document = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document ${W}><w:body>${body}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1304" w:bottom="1440" w:left="1304" w:header="709" w:footer="709" w:gutter="0"/></w:sectPr></w:body></w:document>`

  const lvls = ordered => Array.from({ length: 9 }, (_, i) =>
    `<w:lvl w:ilvl="${i}"><w:start w:val="1"/><w:numFmt w:val="${ordered ? ['decimal', 'lowerLetter', 'lowerRoman'][i % 3] : 'bullet'}"/><w:lvlText w:val="${ordered ? `%${i + 1}.` : ['•', '◦', '▪'][i % 3]}"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="${720 * (i + 1)}" w:hanging="360"/></w:pPr></w:lvl>`).join('')
  const numbering = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:numbering ${W}><w:abstractNum w:abstractNumId="1"><w:multiLevelType w:val="hybridMultilevel"/>${lvls(false)}</w:abstractNum><w:abstractNum w:abstractNumId="2"><w:multiLevelType w:val="hybridMultilevel"/>${lvls(true)}</w:abstractNum>${nums.map((a, i) => `<w:num w:numId="${i + 1}"><w:abstractNumId w:val="${a}"/>${a === 2 ? '<w:lvlOverride w:ilvl="0"><w:startOverride w:val="1"/></w:lvlOverride>' : ''}</w:num>`).join('')}</w:numbering>`

  const heading = (n, size, space) => `<w:style w:type="paragraph" w:styleId="Heading${n}"><w:name w:val="heading ${n}"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:spacing w:before="${space}" w:after="120"/><w:outlineLvl w:val="${n - 1}"/></w:pPr><w:rPr><w:b/><w:color w:val="1F3A8A"/><w:sz w:val="${size}"/></w:rPr></w:style>`
  const styles = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:styles ${W}><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:cs="Calibri"/><w:sz w:val="22"/><w:lang w:val="en-GB"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="120" w:line="276" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>${heading(1, 36, 360)}${heading(2, 28, 280)}${heading(3, 24, 240)}${heading(4, 22, 200)}<w:style w:type="paragraph" w:styleId="ListParagraph"><w:name w:val="List Paragraph"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:after="60"/><w:contextualSpacing/></w:pPr></w:style><w:style w:type="paragraph" w:styleId="Quote"><w:name w:val="Quote"/><w:basedOn w:val="Normal"/><w:pPr><w:ind w:left="720"/></w:pPr><w:rPr><w:i/><w:color w:val="555555"/></w:rPr></w:style><w:style w:type="paragraph" w:styleId="Code"><w:name w:val="Code"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:after="0"/></w:pPr><w:rPr><w:rFonts w:ascii="Consolas" w:hAnsi="Consolas"/><w:sz w:val="20"/></w:rPr></w:style><w:style w:type="character" w:styleId="Hyperlink"><w:name w:val="Hyperlink"/><w:rPr><w:color w:val="2F5BEA"/><w:u w:val="single"/></w:rPr></w:style><w:style w:type="table" w:styleId="TableGrid"><w:name w:val="Table Grid"/><w:tblPr><w:tblBorders><w:top w:val="single" w:sz="4" w:color="BFC6D6"/><w:left w:val="single" w:sz="4" w:color="BFC6D6"/><w:bottom w:val="single" w:sz="4" w:color="BFC6D6"/><w:right w:val="single" w:sz="4" w:color="BFC6D6"/><w:insideH w:val="single" w:sz="4" w:color="BFC6D6"/><w:insideV w:val="single" w:sz="4" w:color="BFC6D6"/></w:tblBorders><w:tblCellMar><w:left w:w="100" w:type="dxa"/><w:right w:w="100" w:type="dxa"/></w:tblCellMar></w:tblPr></w:style></w:styles>`

  const now = new Date().toISOString().replace(/\.\d+Z$/, 'Z')
  const rels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rIdStyles" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/><Relationship Id="rIdNumbering" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering" Target="numbering.xml"/>${links.map((h, i) => `<Relationship Id="rIdL${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="${xmlEscape(h)}" TargetMode="External"/>`).join('')}</Relationships>`
  return writeZip([
    ['[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>'],
    ['_rels/.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>'],
    ['docProps/core.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${xmlEscape(title)}</dc:title><dc:creator>${xmlEscape(author)}</dc:creator><dcterms:created xsi:type="dcterms:W3CDTF">${now}</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">${now}</dcterms:modified></cp:coreProperties>`],
    ['word/_rels/document.xml.rels', rels],
    ['word/document.xml', document],
    ['word/styles.xml', styles],
    ['word/numbering.xml', numbering],
  ])
}
