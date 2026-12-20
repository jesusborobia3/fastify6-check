#!/usr/bin/env node
'use strict'
const fs = require('fs')
const path = require('path')
const { scan } = require('../src/scan')
const { scanContentKeys } = require('../src/content-keys')

const HELP = `fastify6-check [dir] [options]

Reads the Fastify plugins installed in <dir>/node_modules and tells you which
ones will refuse to register on Fastify 6 (FST_ERR_PLUGIN_VERSION_MISMATCH)
or will make npm install fail (peer range). It also reads the code in <dir> and
lists the media type keys in body and response schemas that Fastify 6 rejects.

  --target <version>   Fastify version to check against (default 6.0.0)
  --format <f>         text (default), json, github or markdown
  --fail-on <level>    error, warning or none (default none)
  --all                also list plugins that are fine
  -h, --help
`

function parseArgs (argv) {
  const o = { dir: '.', target: '6.0.0', format: 'text', failOn: 'none', all: false }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '-h' || a === '--help') o.help = true
    else if (a === '--target') o.target = argv[++i]
    else if (a === '--format') o.format = argv[++i]
    else if (a === '--fail-on') o.failOn = argv[++i]
    else if (a === '--all') o.all = true
    else if (a.startsWith('-')) throw new Error('unknown option ' + a)
    else o.dir = a
  }
  if (!['text', 'json', 'github', 'markdown'].includes(o.format)) throw new Error('bad --format')
  if (!['error', 'warning', 'none'].includes(o.failOn)) throw new Error('bad --fail-on')
  if (!/^\d+\.\d+\.\d+/.test(o.target)) throw new Error('bad --target')
  return o
}

function depLine (dir, name) {
  try {
    const lines = fs.readFileSync(path.join(dir, 'package.json'), 'utf8').split('\n')
    const i = lines.findIndex((l) => l.includes(`"${name}"`))
    return i >= 0 ? i + 1 : 1
  } catch { return 1 }
}

const INDEX = 'https://jesusborobia3.github.io/fastify6-check/'
// Same anchor as index/site.js: "@fastify/cors" -> "#fastify-cors". Only plugins in Ecosystem.md have a row.
const indexUrl = (name) => INDEX + '#' + String(name).replace(/^@/, '').replace(/[^A-Za-z0-9._-]+/g, '-')

const esc = (s) => String(s).replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A')

const escProp = (s) => esc(s).replace(/:/g, '%3A').replace(/,/g, '%2C')

// Keep untrusted package metadata as plain Markdown table-cell text.
const mdCell = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/[\r\n]+/g, ' ').replace(/[\\|\x60*_\[\]]/g, '\\$&')

function renderMarkdown (shown, keys) {
  const out = [
    '| Plugin | Installed version | Declared range | Verdict | Index |',
    '| --- | --- | --- | --- | --- |'
  ]
  for (const p of shown) {
    const ranges = p.ranges.map((r) => r.range)
    if (p.peer && !ranges.includes(p.peer)) ranges.push(p.peer)
    out.push('| ' + [mdCell(p.name), mdCell(p.version), mdCell(ranges.join(', ') || '(none)'),
      mdCell(p.status), '[Index](' + indexUrl(p.name) + ')'].join(' | ') + ' |')
  }
  if (keys.length) {
    out.push('', '| File | Schema | Key | Level | Problem |', '| --- | --- | --- | --- | --- |')
    for (const k of keys) out.push('| ' + [k.file + ':' + k.line, k.part, k.key, k.level, k.message].map(mdCell).join(' | ') + ' |')
  }
  return out.join('\n')
}

function render (res, o) {
  const keys = res.contentKeys || []
  const shown = res.plugins.filter((p) => o.all || p.issues.length)
  if (o.format === 'json') return JSON.stringify({ ...res, plugins: o.all ? res.plugins : shown }, null, 2)
  if (o.format === 'markdown') return renderMarkdown(shown, keys)
  const out = []
  if (o.format === 'github') {
    for (const p of shown) {
      for (const i of p.issues) {
        const file = path.join(o.dir, 'package.json').replace(/^\.\//, '')
        const where = p.direct ? `file=${file},line=${depLine(o.dir, p.name)},` : `file=${file},`
        const via = p.direct ? '' : ` (installed as a dependency of another package, in ${p.dir})`
        out.push(`::${i.level} ${where}title=${esc(p.name + ' ' + p.version)}::${esc(i.message + via)}`)
      }
    }
  }
  if (o.format === 'github') {
    for (const k of keys) {
      const file = path.join(o.dir, k.file).split(path.sep).join('/')
      out.push(`::${k.level} file=${escProp(file)},line=${k.line},title=Fastify 6 content key::${esc(k.message)}`)
    }
  }
  const breaks = res.plugins.filter((p) => p.status === 'breaks')
  const peer = res.plugins.filter((p) => p.status === 'peer-only')
  out.push(`Fastify installed: ${res.fastify || 'none'} · target: ${res.target}`)
  out.push(`${res.plugins.length} Fastify plugins found: ${breaks.length} break, ${peer.length} only conflict on the peer range, ` +
    `${res.plugins.filter((p) => p.status === 'ok').length} ok, ${res.plugins.filter((p) => p.status === 'unchecked').length} declare no Fastify range`)
  if (keys.length) out.push(`Media type keys to change in your schemas: ${keys.length}`)
  if (o.format === 'text') {
    for (const k of keys) out.push('', `${k.level.toUpperCase().padEnd(9)} ${k.file}:${k.line}`, '  ' + k.message)
    for (const p of shown) {
      out.push('')
      out.push(`${p.status.toUpperCase().padEnd(9)} ${p.name}@${p.version}${p.direct ? '' : '  (transitive: ' + p.dir + ')'}`)
      for (const i of p.issues) out.push(`  ${i.level}: ${i.message}${i.at ? `  [${i.at.file}:${i.at.line}]` : ''}`)
      if (p.status === 'breaks' || p.status === 'peer-only') out.push(`  index: ${indexUrl(p.name)}`)
      if (o.all && !p.issues.length) out.push(`  declares ${p.ranges.map((r) => r.range).join(', ') || '(nothing)'}`)
    }
    if (breaks.length) {
      out.push('')
      out.push('Fix: upgrade each plugin to a release that declares Fastify 6, or replace it. Index of the Ecosystem.md plugins: ' + INDEX)
    }
  }
  return out.join('\n')
}

function main () {
  let o
  try { o = parseArgs(process.argv.slice(2)) } catch (e) { console.error(e.message + '\n\n' + HELP); process.exit(2) }
  if (o.help) { console.log(HELP); return }
  let res
  try { res = { ...scan(o.dir, { target: o.target }), contentKeys: scanContentKeys(o.dir) } } catch (e) { console.error('fastify6-check: ' + e.message); process.exit(2) }
  console.log(render(res, o))
  const lv = [...res.plugins.flatMap((p) => p.issues), ...res.contentKeys].map((i) => i.level)
  if ((o.failOn === 'error' && lv.includes('error')) || (o.failOn === 'warning' && lv.length)) process.exit(1)
}

if (require.main === module) main()
module.exports = { parseArgs, render }
