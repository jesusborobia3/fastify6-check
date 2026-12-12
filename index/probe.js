'use strict'
// Load test: installs each plugin from data/index.json next to fastify@next in
// index/probe/ and runs probe.mjs. Results go to data/probe.json, keyed by
// package name and tied to the version tested (a new release is re-tested).
//
//   node index/probe.js [--limit N] [--only a,b] [--max-minutes M]

const fs = require('fs')
const path = require('path')
const { execFileSync, spawnSync } = require('child_process')

const ROOT = path.join(__dirname, '..')
const WORK = path.join(__dirname, 'probe')
const INDEX = path.join(ROOT, 'data', 'index.json')
const OUT = path.join(ROOT, 'data', 'probe.json')
const NPM = ['--no-save', '--legacy-peer-deps', '--ignore-scripts', '--no-audit', '--no-fund', '--loglevel=error']

function parseLine (stdout) {
  const line = String(stdout || '').trim().split('\n').filter((l) => l.startsWith('{')).pop()
  if (!line) return null
  try { return JSON.parse(line) } catch { return null }
}

function crashLine (stderr) {
  const lines = String(stderr || '').split('\n').map((l) => l.trim()).filter(Boolean)
  const err = lines.find((l) => /^[\w.]*(Error|Exception)\b/.test(l)) || lines.filter((l) => !/^Node\.js v/.test(l)).pop()
  return (err || 'no output').slice(0, 200)
}

// "Cannot find module 'x/y'" or "Cannot find package 'x'" -> package name.
function missingPackage (error) {
  const m = /Cannot find (?:module|package) '([^']+)'/.exec(String(error || ''))
  if (!m || m[1].startsWith('.') || m[1].startsWith('/') || m[1].startsWith('node:')) return null
  const parts = m[1].split('/')
  return m[1].startsWith('@') ? parts.slice(0, 2).join('/') : parts[0]
}

function install (pkgs) {
  execFileSync('npm', ['install', ...NPM, ...pkgs], { cwd: WORK, stdio: 'pipe', timeout: 240000 })
}

function run (name) {
  const r = spawnSync(process.execPath, ['probe.mjs', name], { cwd: WORK, timeout: 45000, encoding: 'utf8', env: { ...process.env, NODE_ENV: 'production' } })
  return parseLine(r.stdout) || { real: 'crash', sim: 'crash', error: crashLine(r.stderr || (r.error && r.error.message)) }
}

function probeOne (p, fastifyVersion) {
  const base = { version: p.version, tested: new Date().toISOString().slice(0, 10) }
  const pkgs = [`fastify@${fastifyVersion}`, `${p.name}@${p.version}`]
  try { install(pkgs) } catch (e) {
    return { ...base, real: 'install-error', sim: 'install-error', error: String(e.stderr || e.message).split('\n').find((l) => /ERR/.test(l))?.slice(0, 200) || 'npm install failed' }
  }
  let res = run(p.name)
  // --legacy-peer-deps skips peers (a driver, a client library): add the one
  // that is missing and try again, at most three times.
  for (let i = 0; i < 3 && res.real === 'import-error'; i++) {
    const miss = missingPackage(res.error)
    if (!miss || pkgs.some((x) => x.startsWith(miss + '@')) || miss === p.name) break
    pkgs.push(miss)
    try { install(pkgs) } catch { break }
    res = run(p.name)
  }
  const extra = pkgs.slice(2)
  return { ...base, fastify: res.fastify || fastifyVersion, real: res.real, sim: res.sim, ...(res.error ? { error: res.error.split('\n')[0].replace(/(\/[^\s'"]*)?\/node_modules\//g, 'node_modules/').replace(/\/(?:home|tmp|Users|root|var|private)\/[^\s'"]*/g, '<path>').slice(0, 200) } : {}), ...(extra.length ? { added: extra } : {}) }
}

function main () {
  const args = process.argv.slice(2)
  const opt = (k) => args.includes(k) ? args[args.indexOf(k) + 1] : null
  const limit = Number(opt('--limit')) || Infinity
  const only = opt('--only') ? opt('--only').split(',') : null
  const deadline = Date.now() + (Number(opt('--max-minutes')) || 300) * 60000
  const index = JSON.parse(fs.readFileSync(INDEX, 'utf8'))
  const fastifyVersion = index.fastifyNext || index.fastifyLatest
  const prev = fs.existsSync(OUT) ? JSON.parse(fs.readFileSync(OUT, 'utf8')) : { results: {} }
  // Results from another Fastify prerelease are kept but re-tested first.
  let todo = index.plugins.filter((p) => p.version)
  if (only) todo = todo.filter((p) => only.includes(p.name))
  todo.sort((a, b) => stale(a) - stale(b))
  function stale (p) {
    const r = prev.results[p.name]
    return r && r.version === p.version && r.fastify === fastifyVersion ? 1 : 0
  }
  todo = todo.filter((p) => only || stale(p) === 0).slice(0, limit)
  let n = 0
  for (const p of todo) {
    if (Date.now() > deadline) break
    prev.results[p.name] = probeOne(p, fastifyVersion)
    n++
    process.stdout.write(`${p.name}: ${prev.results[p.name].real}/${prev.results[p.name].sim}\n`)
  }
  prev.fastify = fastifyVersion
  prev.updated = new Date().toISOString()
  fs.writeFileSync(OUT, JSON.stringify(prev, null, 1) + '\n')
  console.log(`probed ${n} of ${todo.length}`)
}

if (require.main === module) main()

module.exports = { parseLine, crashLine, missingPackage }
