'use strict'
const fs = require('fs')
const path = require('path')
const { satisfies, validRange, parseVersion } = require('./semver')

// Directories inside a package that never hold the code that registers the plugin.
const SKIP_DIRS = new Set(['node_modules', 'test', 'tests', '__tests__', 'example', 'examples',
  'bench', 'benchmark', 'benchmarks', 'docs', 'coverage', '.github', 'types', 'fixtures'])
const MAX_FILES = 400
const MAX_SIZE = 600 * 1024
// `fastify: '5.x'` inside the metadata object passed to fastify-plugin
// (or set as Symbol.for('plugin-meta')). Bundled or minified code is covered too.
const META_RE = /\bfastify\s*:\s*(['"`])([^'"`\n]{1,40})\1/g
const DYNAMIC_META_RE = /\bfastify\s*:\s*[A-Za-z_$][\w$.?]*\.fastify\b/g
const SKIP_PKGS = new Set(['fastify', 'fastify-plugin'])

function readJson (file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')) } catch { return null }
}

function jsFiles (dir, out = [], depth = 0) {
  let ents
  try { ents = fs.readdirSync(dir, { withFileTypes: true }) } catch { return out }
  for (const e of ents) {
    if (out.length >= MAX_FILES) break
    const p = path.join(dir, e.name)
    if (e.isDirectory()) {
      if (!SKIP_DIRS.has(e.name) && depth < 6) jsFiles(p, out, depth + 1)
    } else if (/\.(c|m)?js$/.test(e.name) && !/\.(test|spec)\.(c|m)?js$/.test(e.name)) {
      out.push(p)
    }
  }
  return out
}

function addRange (found, pkgDir, f, src, index, rawRange) {
  const r = typeof rawRange === 'string' ? rawRange.trim() : ''
  if (!r || !/^[\s\dxX*^~<>=|.v-]+$/.test(r) || !validRange(r) || found.has(r)) return
  const line = src.slice(0, index).split('\n').length
  found.set(r, { range: r, file: path.relative(pkgDir, f), line })
}

// Ranges a package declares for Fastify in its plugin metadata.
function declaredRanges (pkgDir) {
  const found = new Map()
  let peerLoaded = false
  let peerRange = null
  const getPeer = () => {
    if (!peerLoaded) {
      peerLoaded = true
      const pj = readJson(path.join(pkgDir, 'package.json'))
      peerRange = pj && pj.peerDependencies && pj.peerDependencies.fastify
    }
    return peerRange
  }
  for (const f of jsFiles(pkgDir)) {
    let st
    try { st = fs.statSync(f) } catch { continue }
    if (st.size > MAX_SIZE) continue
    const src = fs.readFileSync(f, 'utf8')
    if (!src.includes('fastify')) continue
    META_RE.lastIndex = 0
    let m
    while ((m = META_RE.exec(src))) addRange(found, pkgDir, f, src, m.index, m[2])
    DYNAMIC_META_RE.lastIndex = 0
    while ((m = DYNAMIC_META_RE.exec(src))) addRange(found, pkgDir, f, src, m.index, getPeer())
  }
  return [...found.values()]
}

// All package directories below a node_modules folder (npm, yarn, pnpm).
function packageDirs (nm, out = [], depth = 0) {
  let ents
  try { ents = fs.readdirSync(nm, { withFileTypes: true }) } catch { return out }
  for (const e of ents) {
    if (!e.isDirectory() && !e.isSymbolicLink()) continue
    const p = path.join(nm, e.name)
    if (e.name === '.pnpm') {
      for (const s of safeList(p)) packageDirs(path.join(p, s, 'node_modules'), out, depth + 1)
    } else if (e.name.startsWith('@')) {
      for (const s of safeList(p)) visit(path.join(p, s))
    } else if (!e.name.startsWith('.')) visit(p)
  }
  function visit (dir) {
    out.push(dir)
    if (depth < 8) packageDirs(path.join(dir, 'node_modules'), out, depth + 1)
  }
  return out
}

function safeList (d) { try { return fs.readdirSync(d) } catch { return [] } }

function installedFastify (root) {
  const pj = readJson(path.join(root, 'node_modules', 'fastify', 'package.json'))
  return pj && pj.version
}

// Status of one plugin against the target Fastify version.
function judge ({ ranges, peer }, target, current) {
  const t = parseVersion(target)
  const releaseTarget = { ...t, pre: null }
  const issues = []
  const bad = ranges.filter((r) => !safeSat(releaseTarget, r.range))
  if (ranges.length && bad.length === ranges.length) {
    issues.push({ level: 'error', code: 'FST_ERR_PLUGIN_VERSION_MISMATCH', at: bad[0],
      message: `declares fastify '${bad[0].range}': registering it on Fastify ${target} throws FST_ERR_PLUGIN_VERSION_MISMATCH` })
  }
  const cur = current && parseVersion(current)
  if (cur && ranges.length) {
    const curRelease = { ...cur, pre: null }
    const nowBad = ranges.filter((r) => !safeSat(curRelease, r.range))
    if (nowBad.length === ranges.length && !cur.pre) {
      issues.push({ level: 'error', code: 'BROKEN_NOW', at: nowBad[0],
        message: `declares fastify '${nowBad[0].range}', which already excludes the installed Fastify ${current}` })
    }
  }
  if (peer && validRange(peer) && !safeSat(releaseTarget, peer)) {
    issues.push({ level: 'warning', code: 'PEER_RANGE',
      message: `peerDependencies.fastify is '${peer}': npm install fails with ERESOLVE next to Fastify ${target} unless you pass --legacy-peer-deps` })
  }
  let status = 'ok'
  if (issues.some((i) => i.level === 'error')) status = 'breaks'
  else if (issues.length) status = 'peer-only'
  else if (!ranges.length) status = 'unchecked'
  return { status, issues }
}

function safeSat (v, r) { try { return satisfies(v, r) } catch { return true } }

function scan (root, { target = '6.0.0' } = {}) {
  const nm = path.join(root, 'node_modules')
  if (!fs.existsSync(nm)) {
    if (fs.existsSync(path.join(root, '.pnp.cjs'))) {
      throw new Error(`Yarn PnP detected: no node_modules in ${root}. Set nodeLinker: node-modules in .yarnrc.yml and run yarn install before checking.`)
    }
    throw new Error(`no node_modules in ${root}: run npm install first`)
  }
  const rootPkg = readJson(path.join(root, 'package.json')) || {}
  const direct = new Set(Object.keys({ ...rootPkg.dependencies, ...rootPkg.devDependencies, ...rootPkg.optionalDependencies }))
  const current = installedFastify(root)
  const seen = new Map()
  for (const dir of packageDirs(nm)) {
    const pj = readJson(path.join(dir, 'package.json'))
    if (!pj || !pj.name || SKIP_PKGS.has(pj.name)) continue
    const key = pj.name + '@' + pj.version
    if (seen.has(key)) continue
    const peer = pj.peerDependencies && pj.peerDependencies.fastify
    const deps = { ...pj.dependencies, ...pj.peerDependencies }
    const isPlugin = 'fastify-plugin' in deps || 'fastify' in deps || /fastify/.test(pj.name)
    if (!isPlugin) continue
    const ranges = declaredRanges(dir)
    if (!ranges.length && !peer) continue
    const res = judge({ ranges, peer }, target, current)
    seen.set(key, {
      name: pj.name, version: pj.version, direct: direct.has(pj.name),
      dir: path.relative(root, dir), ranges, peer: peer || null, ...res
    })
  }
  const plugins = [...seen.values()].sort((a, b) => a.name.localeCompare(b.name))
  return { target, fastify: current || null, plugins }
}

module.exports = { scan, judge, declaredRanges, packageDirs }
