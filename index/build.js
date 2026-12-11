'use strict'
// Builds data/index.json: every plugin in Fastify's Ecosystem.md, read from the
// tarball of its latest npm version and judged with the same code as the CLI.
// Load-test results (data/probe.json, written by probe.js) are merged in.
//
//   node index/build.js [--limit N] [--only name,name]

const fs = require('fs')
const os = require('os')
const path = require('path')
const { execFileSync } = require('child_process')
const { parseEcosystem, ECOSYSTEM_URL } = require('./ecosystem')
const { declaredRanges, judge } = require('../src/scan')
const { parseVersion, cmp } = require('../src/semver')

const ROOT = path.join(__dirname, '..')
const DATA = path.join(ROOT, 'data')
const REGISTRY = 'https://registry.npmjs.org/'
const UA = { 'user-agent': 'fastify6-check-index (+https://github.com/jesusborobia3/fastify6-check)' }

async function getJson (url) {
  for (let i = 0; i < 3; i++) {
    try {
      const r = await fetch(url, { headers: UA, signal: AbortSignal.timeout(30000) })
      if (r.status === 404) return null
      if (r.ok) return await r.json()
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 1500 * (i + 1)))
  }
  throw new Error('failed: ' + url)
}

async function getBuf (url) {
  const r = await fetch(url, { headers: UA, signal: AbortSignal.timeout(60000) })
  if (!r.ok) throw new Error(`${r.status} ${url}`)
  return Buffer.from(await r.arrayBuffer())
}

function regUrl (name) { return REGISTRY + name.replace('/', '%2f') }

// Static facts for one package: declared ranges in its code, peer, dates.
async function inspect (entry, target, current) {
  const meta = await getJson(regUrl(entry.name))
  if (!meta || !meta['dist-tags'] || !meta['dist-tags'].latest) {
    return { ...entry, status: 'not-on-npm' }
  }
  const version = meta['dist-tags'].latest
  const v = meta.versions[version] || {}
  const peer = (v.peerDependencies && v.peerDependencies.fastify) || null
  const next = pickNext(meta, version)
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'f6i-'))
  let ranges = []
  try {
    const tgz = path.join(tmp, 'p.tgz')
    fs.writeFileSync(tgz, await getBuf(v.dist.tarball))
    fs.mkdirSync(path.join(tmp, 'x'))
    execFileSync('tar', ['-xzf', tgz, '-C', path.join(tmp, 'x'), '--no-same-owner', '--no-same-permissions'], { stdio: 'ignore' })
    const top = fs.readdirSync(path.join(tmp, 'x'))[0]
    ranges = top ? declaredRanges(path.join(tmp, 'x', top)) : []
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true })
  }
  const res = judge({ ranges, peer }, target, current)
  let status = res.status
  if (!ranges.length && !peer) status = 'unchecked'
  return {
    ...entry,
    version,
    published: (meta.time && meta.time[version]) || null,
    deprecated: v.deprecated ? String(v.deprecated).slice(0, 200) : null,
    ranges: ranges.map((r) => r.range),
    peer,
    next,
    status,
    brokenNow: res.issues.some((i) => i.code === 'BROKEN_NOW'),
    peerBlocks: res.issues.some((i) => i.code === 'PEER_RANGE')
  }
}

// The newest prerelease tag newer than latest (e.g. a "next" or "alpha" build for Fastify 6).
function pickNext (meta, latest) {
  const tags = meta['dist-tags'] || {}
  for (const t of ['next', 'alpha', 'beta', 'rc']) {
    if (tags[t] && tags[t] !== latest && newer(tags[t], latest)) return tags[t]
  }
  return null
}

function newer (a, b) {
  try { return cmp(parseVersion(a), parseVersion(b)) > 0 } catch { return false }
}

async function pool (items, n, fn) {
  const out = new Array(items.length)
  let i = 0
  await Promise.all(Array.from({ length: n }, async () => {
    while (i < items.length) {
      const k = i++
      try { out[k] = await fn(items[k]) } catch (e) { out[k] = { ...items[k], status: 'error', error: String(e.message || e).slice(0, 200) } }
    }
  }))
  return out
}

// Combine the static verdict with the load test, which wins when it is conclusive.
function verdict (row, probe) {
  if (!probe) return row.status
  if (probe.sim === 'mismatch') return 'breaks'
  if (probe.sim === 'loads' || probe.sim === 'version-ok') return row.peerBlocks ? 'peer-only' : 'ok'
  return row.status
}

function summarize (plugins) {
  const s = {}
  for (const p of plugins) {
    const k = `${p.section}:${p.verdict}`
    s[k] = (s[k] || 0) + 1
  }
  return s
}

async function main () {
  const args = process.argv.slice(2)
  const limit = args.includes('--limit') ? Number(args[args.indexOf('--limit') + 1]) : Infinity
  const only = args.includes('--only') ? args[args.indexOf('--only') + 1].split(',') : null
  const md = await (await fetch(ECOSYSTEM_URL, { headers: UA })).text()
  let entries = parseEcosystem(md).filter((e) => e.section !== 'tools')
  if (only) entries = entries.filter((e) => only.includes(e.name))
  entries = entries.slice(0, limit)
  const fmeta = await getJson(regUrl('fastify'))
  const current = fmeta['dist-tags'].latest
  const nextFastify = fmeta['dist-tags'].next || null
  const target = '6.0.0'
  const rows = await pool(entries, 4, (e) => inspect(e, target, current))
  const probePath = path.join(DATA, 'probe.json')
  const probes = fs.existsSync(probePath) ? JSON.parse(fs.readFileSync(probePath, 'utf8')).results || {} : {}
  for (const r of rows) {
    const p = probes[r.name]
    r.probe = p && p.version === r.version ? p : null
    r.verdict = verdict(r, r.probe)
  }
  const out = {
    generated: new Date().toISOString(),
    source: ECOSYSTEM_URL,
    target,
    fastifyLatest: current,
    fastifyNext: nextFastify,
    summary: summarize(rows),
    plugins: rows
  }
  fs.mkdirSync(DATA, { recursive: true })
  fs.writeFileSync(path.join(DATA, 'index.json'), JSON.stringify(out, null, 1) + '\n')
  console.log(JSON.stringify(out.summary))
}

if (require.main === module) main().catch((e) => { console.error(e); process.exit(1) })

module.exports = { verdict, summarize, pickNext, newer }
