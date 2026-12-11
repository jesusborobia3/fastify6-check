#!/usr/bin/env node
'use strict'
// Verdict changes between two index runs, prepended to data/events.json (feeds the RSS).
// Usage: node index/events.js <old index.json> <new index.json> [--out data/events.json]
// With no old file (first run) it records nothing, so the feed does not start with 182 "new" items.
const fs = require('fs')
const path = require('path')

// Worst to best. "unchecked" sits next to "ok": Fastify does not check those plugins at all.
const ORDER = ['breaks', 'peer-only', 'unchecked', 'ok']

function changes (oldIdx, newIdx, when) {
  if (!oldIdx || !Array.isArray(oldIdx.plugins) || !oldIdx.plugins.length) return []
  const before = new Map(oldIdx.plugins.map((p) => [p.name, p]))
  const date = when || newIdx.generated || new Date().toISOString()
  const out = []
  for (const p of newIdx.plugins || []) {
    const o = before.get(p.name)
    if (!o) {
      out.push({ date, name: p.name, from: null, to: p.verdict, version: p.version, kind: 'added' })
    } else if (o.verdict !== p.verdict) {
      // Same version, different verdict: the load test reached it for the first time or Fastify changed.
      const kind = o.version === p.version ? 'retest' : 'release'
      out.push({ date, name: p.name, from: o.verdict, to: p.verdict, version: p.version, prevVersion: o.version, kind })
    }
  }
  return out
}

function direction (from, to) {
  if (from === null) return 'added'
  const a = ORDER.indexOf(from)
  const b = ORDER.indexOf(to)
  return b > a ? 'better' : b < a ? 'worse' : 'same'
}

function append (file, items, keep = 300) {
  let all = []
  try { all = JSON.parse(fs.readFileSync(file, 'utf8')) } catch { /* first run */ }
  all = [...items, ...all].slice(0, keep)
  fs.writeFileSync(file, JSON.stringify(all, null, 1) + '\n')
  return all
}

function readJson (f) {
  try { return JSON.parse(fs.readFileSync(f, 'utf8')) } catch { return null }
}

if (require.main === module) {
  const [oldF, newF] = process.argv.slice(2)
  const outI = process.argv.indexOf('--out')
  const out = outI > 0 ? process.argv[outI + 1] : path.join(__dirname, '..', 'data', 'events.json')
  const items = changes(readJson(oldF), readJson(newF))
  append(out, items)
  console.log(`${items.length} change(s)`)
}

module.exports = { changes, direction, append, ORDER }
