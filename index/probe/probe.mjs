// Registers one plugin on the installed Fastify (the 6.x prerelease) twice:
//   real: as installed. During the alpha Fastify skips the version check for
//         plugins that target 5.x, so these mostly load.
//   sim:  with app.version reported as 6.0.0, which is what the final release
//         will do. A plugin whose fastify-plugin range excludes 6 throws here.
// Prints one JSON line. Usage: node probe.mjs <package-name>
import Fastify from 'fastify'
import { createRequire } from 'module'

const name = process.argv[2]
const require = createRequire(import.meta.url)
const TIMEOUT = 10000

const META = Symbol.for('plugin-meta')
const SKIP = Symbol.for('skip-override')
const isClass = (f) => /^class[\s{]/.test(Function.prototype.toString.call(f))

// The function to register: one marked by fastify-plugin first, then the
// default export, then any other function that is not a class.
function pickPlugin (mod) {
  const cands = []
  const add = (v) => { if (typeof v === 'function' && !cands.includes(v)) cands.push(v) }
  add(mod && mod.default); add(mod); add(mod && mod.default && mod.default.default); add(mod && mod.plugin)
  for (const o of [mod, mod && mod.default]) {
    if (o && (typeof o === 'object' || typeof o === 'function')) for (const v of Object.values(o)) add(v)
  }
  return cands.find((f) => f[META] || f[SKIP]) || cands.find((f) => !isClass(f)) || null
}

// Errors a plugin throws outside the register promise (in a callback, a timer...)
// would kill the process; they are routed to the mode being tested instead.
let failCurrent = null
const onStray = (e) => { if (failCurrent) failCurrent(e || new Error('unknown error')) }
process.on('uncaughtException', onStray)
process.on('unhandledRejection', onStray)

function withTimeout (p) {
  let t
  return Promise.race([p, new Promise((resolve, reject) => { failCurrent = reject; t = setTimeout(() => reject(Object.assign(new Error('timeout'), { code: 'PROBE_TIMEOUT' })), TIMEOUT) })])
    .finally(() => { clearTimeout(t); failCurrent = null })
}

async function tryMode (fn, sim) {
  const app = Fastify({ logger: false })
  if (sim) Object.defineProperty(app, 'version', { configurable: true, get: () => '6.0.0' })
  try {
    await withTimeout((async () => { app.register(fn, {}); await app.ready() })())
    return { result: 'loads' }
  } catch (e) {
    const code = (e && e.code) || (e && e.name) || 'Error'
    if (code === 'FST_ERR_PLUGIN_VERSION_MISMATCH') return { result: 'mismatch', message: String(e.message).slice(0, 200) }
    if (code === 'PROBE_TIMEOUT') return { result: 'timeout' }
    // checkVersion runs before anything else in registration, so any other
    // error means the version check passed (the plugin wants options, a DB...).
    return { result: 'version-ok', code: String(code).slice(0, 60), message: String(e && e.message).slice(0, 200) }
  } finally {
    try { await withTimeout(app.close()) } catch {}
  }
}

async function main () {
  const out = { name, fastify: require('fastify/package.json').version }
  let fn
  try {
    let mod
    try { mod = await import(name) } catch (e) {
      if (e && e.code === 'ERR_REQUIRE_ESM') throw e
      mod = require(name)
    }
    fn = pickPlugin(mod)
    if (!fn) throw Object.assign(new Error('no function export'), { code: 'NO_PLUGIN_EXPORT' })
  } catch (e) {
    out.real = out.sim = 'import-error'
    out.error = `${(e && e.code) || 'Error'}: ${String(e && e.message).slice(0, 200)}`
    console.log(JSON.stringify(out))
    process.exit(0)
  }
  const real = await tryMode(fn, false)
  const sim = await tryMode(fn, true)
  out.real = real.result
  out.sim = sim.result
  const detail = sim.result !== 'loads' ? sim : (real.result !== 'loads' ? real : null)
  if (detail && detail.message) out.error = `${detail.code || detail.result}: ${detail.message}`
  console.log(JSON.stringify(out))
  process.exit(0)
}

main()
