// The Markdown subset used for policy documents, shared by the server and the browser.
//
// Policies are stored as Markdown. Every format goes through one block tree:
//   Word import -> tree -> Markdown, Markdown -> tree -> Word export,
//   Markdown -> tree -> editor DOM, editor DOM -> tree -> Markdown.
//
// Blocks: heading {level, inline}, para {inline}, list {ordered, start, items:[{inline, children}]},
//         table {header:[inline], rows:[[inline]]}, quote {blocks}, code {text}, hr.
// Inline: text {text}, strong {children}, em {children}, code {text}, link {href, children}.
//
// No imports, so the browser can load this file as-is.

const ESCAPABLE = /[\\`*_[\]()#+\-.!|>~]/

export function safeHref(href) {
  const h = String(href ?? '').trim()
  return /^(https?:|mailto:)/i.test(h) ? h : null
}

// ---------- Inline ----------

function findClose(s, delim, from) {
  for (let j = from; j < s.length; j++) {
    if (s[j] === '\\') { j++; continue }
    if (s[j] === '`') { const k = s.indexOf('`', j + 1); if (k > 0) { j = k; continue } }
    if (s.startsWith(delim, j)) {
      if (delim.length === 1 && s[j + 1] === delim) { j++; continue }
      if (s[j - 1] !== ' ') return j
    }
  }
  return -1
}

function findBracket(s, from) {
  let depth = 0
  for (let j = from; j < s.length; j++) {
    if (s[j] === '\\') { j++; continue }
    if (s[j] === '[') depth++
    else if (s[j] === ']' && --depth === 0) return j
  }
  return -1
}

export function parseInline(s) {
  const out = []
  let buf = ''
  const flush = () => { if (buf) { out.push({ type: 'text', text: buf }); buf = '' } }
  for (let i = 0; i < s.length;) {
    const ch = s[i]
    if (ch === '\\' && i + 1 < s.length && ESCAPABLE.test(s[i + 1])) { buf += s[i + 1]; i += 2; continue }
    if (ch === '`') {
      const ticks = s.startsWith('``', i) ? '``' : '`'
      const j = s.indexOf(ticks, i + ticks.length)
      if (j > i) { flush(); out.push({ type: 'code', text: s.slice(i + ticks.length, j).trim() || s.slice(i + ticks.length, j) }); i = j + ticks.length; continue }
    }
    if (s.startsWith('***', i) && s[i + 3] && s[i + 3] !== ' ') {
      const j = s.indexOf('***', i + 3)
      if (j > i + 3 && s[j - 1] !== ' ') { flush(); out.push({ type: 'strong', children: [{ type: 'em', children: parseInline(s.slice(i + 3, j)) }] }); i = j + 3; continue }
    }
    if ((s.startsWith('**', i) || s.startsWith('__', i)) && s[i + 2] && s[i + 2] !== ' ') {
      const d = s.slice(i, i + 2)
      const j = findClose(s, d, i + 2)
      if (j > i + 2) { flush(); out.push({ type: 'strong', children: parseInline(s.slice(i + 2, j)) }); i = j + 2; continue }
    }
    if ((ch === '*' || (ch === '_' && !/\w/.test(s[i - 1] ?? ''))) && s[i + 1] && s[i + 1] !== ' ' && s[i + 1] !== ch) {
      const j = findClose(s, ch, i + 1)
      if (j > i + 1 && (ch === '*' || !/\w/.test(s[j + 1] ?? ''))) { flush(); out.push({ type: 'em', children: parseInline(s.slice(i + 1, j)) }); i = j + 1; continue }
    }
    if (ch === '[') {
      const j = findBracket(s, i)
      if (j > 0 && s[j + 1] === '(') {
        const k = s.indexOf(')', j + 2)
        const href = k > 0 && safeHref(s.slice(j + 2, k))
        if (href) { flush(); out.push({ type: 'link', href, children: parseInline(s.slice(i + 1, j)) }); i = k + 1; continue }
      }
    }
    buf += ch
    i++
  }
  flush()
  return normalizeInline(out)
}

// Merge adjacent text and same-format nodes, drop empty formatting, and move edge spaces
// outside ** and * so the Markdown stays valid.
export function normalizeInline(nodes) {
  const out = []
  for (const n of nodes) {
    if (n.type === 'text') {
      if (!n.text) continue
      const last = out.at(-1)
      if (last?.type === 'text') last.text += n.text
      else out.push({ type: 'text', text: n.text })
      continue
    }
    if (n.type === 'strong' || n.type === 'em' || n.type === 'link') {
      const children = normalizeInline(n.children ?? [])
      const text = inlineText(children)
      if (!text.trim()) { if (text) out.push(...normalizeInline([{ type: 'text', text: ' ' }])); continue }
      const lead = text.match(/^\s*/)[0], trail = text.match(/\s*$/)[0]
      if (lead) trimEdge(children, 'start')
      if (trail) trimEdge(children, 'end')
      if (lead) out.push(...normalizeInline([{ type: 'text', text: lead }]))
      const last = out.at(-1)
      if (last && last.type === n.type && n.type !== 'link' && !lead) last.children = normalizeInline([...last.children, ...children])
      else out.push(n.type === 'link' ? { type: 'link', href: n.href, children } : { type: n.type, children })
      if (trail) out.push({ type: 'text', text: trail })
      continue
    }
    if (n.type === 'code') { if (n.text) out.push({ type: 'code', text: n.text }); continue }
  }
  // Re-merge texts created by hoisting.
  return out.reduce((acc, n) => {
    const last = acc.at(-1)
    if (n.type === 'text' && last?.type === 'text') last.text += n.text
    else acc.push(n)
    return acc
  }, [])
}

function trimEdge(nodes, edge) {
  const n = edge === 'start' ? nodes[0] : nodes.at(-1)
  if (!n) return
  if (n.type === 'text' || n.type === 'code') {
    n.text = edge === 'start' ? n.text.replace(/^\s+/, '') : n.text.replace(/\s+$/, '')
    if (!n.text) { edge === 'start' ? nodes.shift() : nodes.pop(); trimEdge(nodes, edge) }
  } else trimEdge(n.children, edge)
}

export function inlineText(nodes) {
  return nodes.map(n => (n.type === 'text' || n.type === 'code' ? n.text : inlineText(n.children ?? []))).join('')
}

// ---------- Blocks ----------

const RE = {
  fence: /^\s{0,3}(```|~~~)/,
  heading: /^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/,
  hr: /^\s{0,3}([-*_])(\s*\1){2,}\s*$/,
  tableSep: /^\s*\|?\s*:?-{1,}:?\s*(\|\s*:?-{1,}:?\s*)*\|?\s*$/,
  quote: /^\s{0,3}>\s?/,
  item: /^(\s*)([-*+]|(\d{1,9})[.)])\s+(.*)$/,
}

const startsBlock = (line, next) =>
  RE.fence.test(line) || RE.heading.test(line) || RE.hr.test(line) || RE.quote.test(line) || RE.item.test(line) ||
  (line.includes('|') && next !== undefined && RE.tableSep.test(next) && next.includes('-'))

function splitRow(line) {
  let s = line.trim()
  if (s.startsWith('|')) s = s.slice(1)
  if (s.endsWith('|') && !s.endsWith('\\|')) s = s.slice(0, -1)
  const cells = []
  let cur = ''
  for (let i = 0; i < s.length; i++) {
    if (s[i] === '\\' && s[i + 1] === '|') { cur += '\\|'; i++; continue }
    if (s[i] === '|') { cells.push(cur.trim()); cur = '' } else cur += s[i]
  }
  cells.push(cur.trim())
  return cells
}

export function parseMarkdown(md) {
  const lines = String(md ?? '').replace(/\r\n?/g, '\n').split('\n')
  const blocks = []
  let i = 0
  while (i < lines.length) {
    const line = lines[i]
    if (!line.trim()) { i++; continue }
    let m
    if ((m = line.match(RE.fence))) {
      const body = []
      i++
      while (i < lines.length && !lines[i].trim().startsWith(m[1])) body.push(lines[i++])
      i++
      blocks.push({ type: 'code', text: body.join('\n') })
    } else if ((m = line.match(RE.heading))) {
      blocks.push({ type: 'heading', level: m[1].length, inline: parseInline(m[2]) })
      i++
    } else if (RE.hr.test(line)) {
      blocks.push({ type: 'hr' })
      i++
    } else if (line.includes('|') && lines[i + 1] !== undefined && RE.tableSep.test(lines[i + 1]) && lines[i + 1].includes('-')) {
      const header = splitRow(line)
      i += 2
      const rows = []
      while (i < lines.length && lines[i].trim() && lines[i].includes('|')) {
        const cells = splitRow(lines[i++])
        rows.push(header.map((_, c) => parseInline(cells[c] ?? '')))
      }
      blocks.push({ type: 'table', header: header.map(parseInline), rows })
    } else if (RE.quote.test(line)) {
      const inner = []
      while (i < lines.length && lines[i].trim() && (RE.quote.test(lines[i]) || !startsBlock(lines[i], lines[i + 1]))) inner.push(lines[i++].replace(RE.quote, ''))
      blocks.push({ type: 'quote', blocks: parseMarkdown(inner.join('\n')) })
    } else if (RE.item.test(line)) {
      const { block, next } = parseList(lines, i)
      blocks.push(block)
      i = next
    } else {
      const para = [line.trim()]
      i++
      while (i < lines.length && lines[i].trim() && !startsBlock(lines[i], lines[i + 1])) para.push(lines[i++].trim())
      blocks.push({ type: 'para', inline: parseInline(para.join(' ')) })
    }
  }
  return blocks
}

function sameList(line, first) {
  const m = (line ?? '').match(RE.item)
  return Boolean(m) && (m[1].length > first.indent || Boolean(m[3]) === first.ordered)
}

function parseList(lines, i) {
  const items = []
  while (i < lines.length) {
    const line = lines[i]
    const m = line.match(RE.item)
    if (m) {
      const indent = m[1].replace(/\t/g, '    ').length
      if (items.length && indent <= items[0].indent && Boolean(m[3]) !== items[0].ordered) break
      items.push({ indent: m[1].replace(/\t/g, '    ').length, ordered: Boolean(m[3]), start: m[3] ? Number(m[3]) : undefined, text: m[4] })
      i++
    } else if (line.trim() && /^\s+/.test(line) && !startsBlock(line, lines[i + 1])) {
      items.at(-1).text += ` ${line.trim()}`
      i++
    } else if (!line.trim() && sameList(lines[i + 1], items[0])) {
      i++
    } else break
  }
  const first = items[0]
  const root = { type: 'list', ordered: first.ordered, ...(first.ordered && first.start !== 1 && { start: first.start }), items: [] }
  const stack = [{ indent: first.indent, list: root }]
  for (const it of items) {
    while (stack.length > 1 && it.indent < stack.at(-1).indent) stack.pop()
    let top = stack.at(-1)
    if (it.indent > top.indent && top.list.items.length) {
      const parent = top.list.items.at(-1)
      parent.children ??= { type: 'list', ordered: it.ordered, items: [] }
      stack.push({ indent: it.indent, list: parent.children })
      top = stack.at(-1)
    }
    top.list.items.push({ inline: parseInline(it.text), children: null })
  }
  return { block: root, next: i }
}

// ---------- Serialise ----------

function escapeText(text) {
  return text.replace(/[\\`*_[\]|]/g, '\\$&').replace(/\s*\n\s*/g, ' ')
}

export function inlineToMarkdown(nodes) {
  return normalizeInline(nodes).map(n => {
    switch (n.type) {
      case 'text': return escapeText(n.text)
      case 'strong': return `**${inlineToMarkdown(n.children)}**`
      case 'em': return `*${inlineToMarkdown(n.children)}*`
      case 'code': return n.text.includes('`') ? `\`\` ${n.text} \`\`` : `\`${n.text}\``
      case 'link': return `[${inlineToMarkdown(n.children)}](${n.href.replace(/[ ()]/g, c => encodeURIComponent(c))})`
      default: return ''
    }
  }).join('')
}

// A paragraph that starts like another block needs its first character escaped.
function guardStart(md) {
  return /^(#{1,6}\s|>|[-+]\s|\d{1,9}[.)]\s|(-\s*){3,}$)/.test(md) ? `\\${md}` : md
}

function listToMarkdown(list, depth) {
  const pad = '   '.repeat(depth)
  return list.items.map((item, n) => {
    const marker = list.ordered ? `${(list.start ?? 1) + n}.` : '-'
    const line = `${pad}${marker} ${inlineToMarkdown(item.inline).trim()}`
    return item.children?.items?.length ? `${line}\n${listToMarkdown(item.children, depth + 1)}` : line
  }).join('\n')
}

export function toMarkdown(blocks) {
  return blocks.map(b => {
    switch (b.type) {
      case 'heading': return `${'#'.repeat(Math.min(Math.max(b.level, 1), 6))} ${inlineToMarkdown(b.inline).trim()}`
      case 'para': return guardStart(inlineToMarkdown(b.inline).trim())
      case 'list': return listToMarkdown(b, 0)
      case 'table': {
        const width = Math.max(b.header.length, ...b.rows.map(r => r.length), 1)
        const row = cells => `| ${Array.from({ length: width }, (_, c) => inlineToMarkdown(cells[c] ?? []).trim() || ' ').join(' | ')} |`
        return [row(b.header), `|${' --- |'.repeat(width)}`, ...b.rows.map(row)].join('\n')
      }
      case 'quote': return toMarkdown(b.blocks).split('\n').map(l => (l ? `> ${l}` : '>')).join('\n')
      case 'code': return `\`\`\`\n${b.text}\n\`\`\``
      case 'hr': return '---'
      default: return ''
    }
  }).filter(s => s.trim()).join('\n\n')
}

// Word count for a Markdown document (used in lists and import summaries).
export function wordCount(md) {
  return (String(md ?? '').replace(/[#*_`>|[\]()-]/g, ' ').match(/\S+/g) ?? []).length
}
