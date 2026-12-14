import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, test } from 'node:test'
import { inlineText, parseInline, parseMarkdown, toMarkdown, wordCount } from '../server/lib/markdown.mjs'
import { OfficeError, csvToSheets, docxToMarkdown, markdownToDocx, parseOfficeFile, readZip, sheetToMarkdown, writeZip, xlsxToSheets } from '../server/lib/office.mjs'

const fixture = name => readFileSync(new URL(`./fixtures/${name}`, import.meta.url))
const roundTrip = md => toMarkdown(parseMarkdown(md))

describe('markdown', () => {
  test('serialising is stable for every supported block', () => {
    const md = [
      '# Title', '## Section', 'Text with **bold**, *italic*, `code` and a [link](https://example.com/a?b=1).',
      '- one\n- two\n   - nested\n- three', '1. first\n2. second', '| A | B |\n| --- | --- |\n| x \\| y | z |',
      '> quoted', '---', '```\ncode block\n```', '\\# not a heading',
    ].join('\n\n')
    const once = roundTrip(md)
    assert.equal(roundTrip(once), once)
    assert.equal(once, md)
  })

  test('a bulleted list and a numbered list stay separate', () => {
    const blocks = parseMarkdown('- a\n- b\n\n1. x\n2. y')
    assert.deepEqual(blocks.map(b => [b.type, b.ordered]), [['list', false], ['list', true]])
    assert.equal(parseMarkdown('- a\n1. x').length, 2)
  })

  test('only http(s) and mailto links survive', () => {
    const js = parseInline('[x](javascript:alert(1)) [y](data:text/html,1) [z](mailto:a@b.c)')
    assert.equal(js.filter(n => n.type === 'link').length, 1)
    assert.match(inlineText(js), /\[x\]\(javascript:alert\(1\)\)/)
  })

  test('special characters are escaped and read back', () => {
    const blocks = [{ type: 'para', inline: [{ type: 'text', text: 'Use *only* tools_v2 [beta] | 5 * 3' }] }]
    const md = toMarkdown(blocks)
    assert.equal(inlineText(parseMarkdown(md)[0].inline), 'Use *only* tools_v2 [beta] | 5 * 3')
  })

  test('word count ignores markup', () => {
    assert.equal(wordCount('# Title\n\n- **one** two\n\n| a | b |'), 5)
  })
})

describe('Word import', () => {
  test('python-docx document: styles, lists, hyperlink, table and title', () => {
    const r = docxToMarkdown(fixture('access-control-policy.docx'))
    assert.equal(r.title, 'Access Control Policy')
    assert.match(r.markdown, /^# Access Control Policy\n\n# 1\. Purpose/)
    assert.match(r.markdown, /\*\*granting, reviewing and removing\*\* access to \*all\* company systems/)
    assert.match(r.markdown, /- Privileged accounts\n {3}- Domain admins\n- Email\n\n1\. Request access/)
    assert.match(r.markdown, /\[NIST CSF\]\(https:\/\/www\.nist\.gov\/cyberframework\)/)
    assert.match(r.markdown, /\| 1\.1 \| 2026-06-01 \| CISO \\\| Deputy \|/)
    assert.equal(r.stats.tables, 1)
    assert.equal(r.headings.find(h => h.level === 2).text, '2.1 Authentication')
  })

  test('LibreOffice document: numbering definitions and nested numbered lists', () => {
    const r = docxToMarkdown(fixture('incident-standard-libreoffice.docx'))
    assert.equal(r.title, 'Incident Response Standard')
    assert.match(r.markdown, /1\. Critical\n {3}1\. Ransomware\n {3}2\. Data breach\n2\. High\n\n- Keep evidence/)
    assert.match(r.markdown, /\| Critical \| 15 minutes \|/)
  })

  test('Markdown -> Word -> Markdown is lossless for the supported subset', () => {
    const md = '# Policy\n\nText with **bold**, *italic*, `code` and [a link](https://example.com).\n\n- a\n- b\n   - c\n\n1. one\n2. two\n\n| H1 | H2 |\n| --- | --- |\n| x \\| y | z |\n\n> quote\n\n---\n\nEnd & <done>.'
    const docx = markdownToDocx(md, { title: 'T & <x>' })
    const back = docxToMarkdown(docx)
    assert.equal(back.markdown, roundTrip(md))
    assert.equal(back.title, 'T & <x>')
  })

  test('parseOfficeFile detects the kind', () => {
    assert.equal(parseOfficeFile('x.docx', fixture('access-control-policy.docx')).kind, 'docx')
    assert.equal(parseOfficeFile('renamed.bin', fixture('control-standard.xlsx')).kind, 'xlsx')
    assert.equal(parseOfficeFile('r.csv', fixture('register.csv')).kind, 'csv')
  })
})

describe('Excel and CSV import', () => {
  test('openpyxl workbook: dates, numbers, empty rows, hidden sheets', () => {
    const [controls, notes] = xlsxToSheets(fixture('control-standard.xlsx'))
    assert.equal(controls.name, 'Controls')
    assert.deepEqual(controls.rows[0], ['Ref', 'Requirement', 'Description', 'Domain', 'Due'])
    assert.deepEqual(controls.rows[1], ['ICS-01', 'Asset inventory', 'Keep an inventory of all hardware & software', 'asset', '2027-03-31'])
    assert.equal(controls.rows.length, 6, 'the empty row is dropped')
    assert.deepEqual(controls.rows[5].slice(0, 3), ['ICS-05', 'Score', '0.3'])
    assert.equal(notes.hidden, true)
  })

  test('LibreOffice workbook with shared strings and dates', () => {
    const [sheet] = xlsxToSheets(fixture('libreoffice.xlsx'))
    assert.deepEqual(sheet.rows, [['ID', 'Title', 'Amount', 'When'], ['A1', 'Alpha', '12.5', '2026-05-01'], ['A2', 'Beta, inc', '7', '2026-06-30']])
  })

  test('CSV: semicolons, quotes, embedded newlines and BOM', () => {
    const [sheet] = csvToSheets(fixture('register.csv').toString('utf8'))
    assert.deepEqual(sheet.rows[1], ['Acceptable Use', 'HR', 'Says "no" to personal use; reviewed'])
    assert.equal(sheet.rows[2][2], 'line one\nline two')
    assert.equal(sheet.rows[0][0], 'Policy')
  })

  test('a sheet becomes a Markdown table document', () => {
    const md = sheetToMarkdown({ rows: [['A', 'B'], ['1', 'x|y']] }, { title: 'Register' })
    assert.equal(md, '# Register\n\n| A | B |\n| --- | --- |\n| 1 | x\\|y |')
  })
})

describe('hostile files are refused', () => {
  const docxWith = (documentXml, extra = []) => writeZip([['word/document.xml', documentXml], ...extra])

  test('not a ZIP, old binary formats, empty and oversized files', () => {
    assert.throws(() => parseOfficeFile('a.docx', Buffer.from('hello world, not a zip file at all')), /Unsupported file/)
    assert.throws(() => parseOfficeFile('a.doc', Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0, 0, 0, 0])), /save it as .docx/)
    assert.throws(() => parseOfficeFile('a.docx', Buffer.alloc(0)), /empty/)
    assert.throws(() => parseOfficeFile('a.csv', Buffer.alloc(11 * 1024 * 1024)), /larger than/)
  })

  test('zip bombs stop at the unpacked size limit', () => {
    const bomb = docxWith(Buffer.alloc(60 * 1024 * 1024, 0x20))
    assert.ok(bomb.length < 1024 * 1024, 'compresses well')
    assert.throws(() => parseOfficeFile('bomb.docx', bomb), err => err instanceof OfficeError && /allowed size/.test(err.message))
  })

  test('DTDs and entity tricks are refused', () => {
    const xxe = '<?xml version="1.0"?><!DOCTYPE d [<!ENTITY x SYSTEM "file:///etc/passwd">]><w:document><w:body><w:p><w:r><w:t>&x;</w:t></w:r></w:p></w:body></w:document>'
    assert.throws(() => parseOfficeFile('x.docx', docxWith(xxe)), /DOCTYPE/)
  })

  test('deep nesting and malformed XML are refused', () => {
    const deep = `<w:document><w:body>${'<a>'.repeat(400)}${'</a>'.repeat(400)}</w:body></w:document>`
    assert.throws(() => parseOfficeFile('d.docx', docxWith(deep)), /nested too deeply/)
    assert.throws(() => parseOfficeFile('m.docx', docxWith('<w:document><w:body></w:p></w:document>')), /damaged/)
  })

  test('encrypted entries are refused', () => {
    const zip = docxWith('<w:document><w:body/></w:document>')
    const cd = zip.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]))
    zip.writeUInt16LE(1, cd + 8) // general purpose flag: encrypted
    assert.throws(() => parseOfficeFile('e.docx', zip), /Password-protected/)
  })

  test('scripts and javascript: links in a document come through as plain text', () => {
    const xml = '<w:document xmlns:w="w" xmlns:r="r"><w:body><w:p><w:r><w:t>&lt;script&gt;alert(1)&lt;/script&gt;</w:t></w:r><w:hyperlink r:id="L1"><w:r><w:t>click</w:t></w:r></w:hyperlink></w:p></w:body></w:document>'
    const rels = '<Relationships><Relationship Id="L1" Target="javascript:alert(1)" TargetMode="External"/></Relationships>'
    const r = parseOfficeFile('s.docx', docxWith(xml, [['word/_rels/document.xml.rels', rels]]))
    assert.equal(r.markdown, '<script>alert(1)</script>click')
  })

  test('readZip lists entries without trusting names for paths', () => {
    const zip = readZip(writeZip([['../../evil.txt', 'x'], ['ok.txt', 'y']]))
    assert.deepEqual(zip.names, ['../../evil.txt', 'ok.txt'])
    assert.equal(zip.text('ok.txt'), 'y')
  })
})
