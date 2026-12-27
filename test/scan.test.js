'use strict'
const test = require('node:test')
const assert = require('node:assert')
const fs = require('fs')
const os = require('os')
const path = require('path')
const { execFileSync, spawnSync } = require('child_process')
const { scan, judge, declaredRanges } = require('../src/scan')

const CLI = path.join(__dirname, '..', 'bin', 'fastify6-check.js')

function pkg (root, rel, pj, files = {}) {
  const dir = path.join(root, rel)
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify(pj))
  for (const [f, src] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true })
    fs.writeFileSync(path.join(dir, f), src)
  }
}

const fp = (range) => `const fp = require('fastify-plugin')\nmodule.exports = fp(async function (f) {}, {\n  fastify: '${range}',\n  name: 'x'\n})\n`

function fixture () {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'f6c-'))
  fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({
    name: 'app', dependencies: { fastify: '^5.0.0', 'plugin-five': '1', 'plugin-wide': '1', 'plugin-old': '1', 'plugin-peer': '1', 'plugin-none': '1', lodash: '1' }
  }, null, 2))
  pkg(root, 'node_modules/fastify', { name: 'fastify', version: '5.12.8' }, { 'fastify.js': fp('5.x') })
  pkg(root, 'node_modules/fastify-plugin', { name: 'fastify-plugin', version: '5.1.0' }, { 'plugin.js': "fastify: '5.x'" })
  pkg(root, 'node_modules/plugin-five', { name: 'plugin-five', version: '2.0.0', dependencies: { 'fastify-plugin': '^5' } }, {
    'index.js': fp('5.x'),
    'test/a.test.js': fp('3.x'),
    'example/e.js': fp('2.x')
  })
  pkg(root, 'node_modules/plugin-wide', { name: 'plugin-wide', version: '1.0.0', dependencies: { 'fastify-plugin': '^5' } }, { 'lib/index.mjs': fp('>=4') })
  pkg(root, 'node_modules/plugin-old', { name: 'plugin-old', version: '0.9.0', dependencies: { 'fastify-plugin': '^4' } }, { 'index.js': fp('4.x') })
  pkg(root, 'node_modules/plugin-peer', { name: 'plugin-peer', version: '1.0.0', peerDependencies: { fastify: '^5.0.0' } }, { 'index.js': 'module.exports = async function () {}' })
  pkg(root, 'node_modules/plugin-none', { name: 'plugin-none', version: '1.0.0', dependencies: { 'fastify-plugin': '^5' } }, { 'index.js': 'module.exports = 1' })
  pkg(root, 'node_modules/lodash', { name: 'lodash', version: '4.0.0' }, { 'index.js': "var o = { fastify: '5.x' }" })
  // transitive, inside a scoped package, and a pnpm-style store
  pkg(root, 'node_modules/@scope/wrapper', { name: '@scope/wrapper', version: '1.0.0', dependencies: { 'fastify-inner': '1' } }, { 'index.js': '' })
  pkg(root, 'node_modules/@scope/wrapper/node_modules/fastify-inner', { name: 'fastify-inner', version: '3.0.0' }, { 'dist/index.cjs': fp('^5.0.0') })
  pkg(root, 'node_modules/.pnpm/fastify-pnpm@1.0.0/node_modules/fastify-pnpm', { name: 'fastify-pnpm', version: '1.0.0' }, { 'index.js': fp('5.x || 6.x') })
  return root
}

test('finds plugins and judges them against 6.0.0', () => {
  const root = fixture()
  const res = scan(root)
  assert.strictEqual(res.fastify, '5.12.8')
  const by = Object.fromEntries(res.plugins.map((p) => [p.name, p]))
  assert.deepStrictEqual(Object.keys(by).sort(), ['fastify-inner', 'fastify-pnpm', 'plugin-five', 'plugin-old', 'plugin-peer', 'plugin-wide'])
  assert.strictEqual(by['plugin-five'].status, 'breaks')
  assert.deepStrictEqual(by['plugin-five'].ranges.map((r) => r.range), ['5.x'], 'test/ and example/ are ignored')
  assert.strictEqual(by['plugin-five'].ranges[0].line, 3)
  assert.strictEqual(by['plugin-wide'].status, 'ok')
  assert.strictEqual(by['plugin-old'].status, 'breaks')
  assert.ok(by['plugin-old'].issues.some((i) => i.code === 'BROKEN_NOW'))
  assert.ok(!by['plugin-five'].issues.some((i) => i.code === 'BROKEN_NOW'))
  assert.strictEqual(by['plugin-peer'].status, 'peer-only')
  assert.strictEqual(by['fastify-inner'].status, 'breaks')
  assert.strictEqual(by['fastify-inner'].direct, false)
  assert.strictEqual(by['fastify-pnpm'].status, 'ok')
  assert.strictEqual(by['plugin-five'].direct, true)
})

test('judge: prerelease target is treated as the final release', () => {
  const r = judge({ ranges: [{ range: '5.x' }], peer: null }, '6.0.0-alpha.6', '6.0.0-alpha.6')
  assert.strictEqual(r.status, 'breaks')
  assert.ok(!r.issues.some((i) => i.code === 'BROKEN_NOW'), 'Fastify lets old plugins load during a prerelease')
})

test('judge: any declared range that accepts the target is enough', () => {
  assert.strictEqual(judge({ ranges: [{ range: '5.x' }, { range: '>=5' }], peer: null }, '6.0.0').status, 'ok')
  assert.strictEqual(judge({ ranges: [], peer: null }, '6.0.0').status, 'unchecked')
})

test('cli: text, json, github and exit codes', () => {
  const root = fixture()
  const txt = execFileSync(process.execPath, [CLI, root], { encoding: 'utf8' })
  assert.match(txt, /6 Fastify plugins found: 3 break, 1 only conflict on the peer range, 2 ok/)
  assert.match(txt, /BREAKS\s+plugin-five@2\.0\.0/)
  assert.doesNotMatch(txt, /plugin-wide/)
  const js = JSON.parse(execFileSync(process.execPath, [CLI, root, '--format', 'json', '--all'], { encoding: 'utf8' }))
  assert.strictEqual(js.plugins.length, 6)
  const gh = execFileSync(process.execPath, [CLI, root, '--format', 'github'], { encoding: 'utf8' })
  assert.match(gh, /^::error file=.*package\.json,line=5,title=plugin-five 2\.0\.0::/m)
  assert.match(gh, /^::warning .*title=plugin-peer 1\.0\.0::.*ERESOLVE/m)
  assert.match(gh, /title=fastify-inner 3\.0\.0::.*transitive|dependency of another package/)
  assert.strictEqual(spawnSync(process.execPath, [CLI, root, '--fail-on', 'error']).status, 1)
  assert.strictEqual(spawnSync(process.execPath, [CLI, root, '--fail-on', 'none']).status, 0)
  assert.strictEqual(spawnSync(process.execPath, [CLI, root, '--target', '5.12.0', '--fail-on', 'warning']).status, 1, 'plugin-old breaks on 5 too')
  assert.strictEqual(spawnSync(process.execPath, [CLI, root, '--format', 'xml']).status, 2)
  assert.strictEqual(spawnSync(process.execPath, [CLI, os.tmpdir() + '/nope-f6c']).status, 2)
})

test('cli: suggest the Yarn node-modules linker only for PnP without node_modules', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'f6c-pnp-'))
  const run = () => spawnSync(process.execPath, [CLI, root, '--format', 'json'], { encoding: 'utf8' })
  try {
    const missing = run()
    assert.strictEqual(missing.status, 2)
    assert.match(missing.stderr, /run npm install first/)

    fs.writeFileSync(path.join(root, '.pnp.cjs'), '')
    const pnp = run()
    assert.strictEqual(pnp.status, 2)
    assert.strictEqual(pnp.stdout, '')
    assert.match(pnp.stderr, /Yarn PnP detected:.*nodeLinker: node-modules.*yarn install/)
    assert.doesNotMatch(pnp.stderr, /npm install/)

    // A leftover PnP marker must not hide an installed plugin.
    pkg(root, 'node_modules/fastify-test', { name: 'fastify-test', version: '1.0.0' }, { 'index.js': fp('5.x') })
    assert.strictEqual(scan(root).plugins[0].name, 'fastify-test')
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})

test('declaredRanges falls back to peerDependencies.fastify for runtime metadata', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'f6c-dyn-'))
  try {
    fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({
      name: 'app',
      dependencies: { fastify: '^5.0.0', 'plugin-dyn-breaks': '1', 'plugin-dyn-ok': '1', 'plugin-dyn-nopeer': '1' }
    }))
    pkg(root, 'node_modules/fastify', { name: 'fastify', version: '5.12.8' }, { 'fastify.js': fp('5.x') })
    pkg(root, 'node_modules/plugin-dyn-breaks', {
      name: 'plugin-dyn-breaks',
      version: '1.0.0',
      dependencies: { 'fastify-plugin': '^5' },
      peerDependencies: { fastify: '^5.0.0' }
    }, {
      'index.js': "const fp = require('fastify-plugin')\nconst { peerDependencies } = require('./package.json')\nmodule.exports = fp(async function () {}, { fastify: peerDependencies.fastify })\n"
    })
    pkg(root, 'node_modules/plugin-dyn-ok', {
      name: 'plugin-dyn-ok',
      version: '1.0.0',
      dependencies: { 'fastify-plugin': '^5' },
      peerDependencies: { fastify: '>=5' }
    }, {
      'index.js': "const fp = require('fastify-plugin')\nconst pkg = require('./package.json')\nmodule.exports = fp(async function () {}, { fastify: pkg.peerDependencies.fastify })\n"
    })
    pkg(root, 'node_modules/plugin-dyn-nopeer', {
      name: 'plugin-dyn-nopeer',
      version: '1.0.0',
      dependencies: { 'fastify-plugin': '^5' }
    }, {
      'index.js': "const fp = require('fastify-plugin')\nmodule.exports = fp(async function () {}, { fastify: peerDependencies.fastify })\n"
    })

    const res = scan(root)
    const by = Object.fromEntries(res.plugins.map((p) => [p.name, p]))
    assert.strictEqual(by['plugin-dyn-breaks'].status, 'breaks')
    assert.deepStrictEqual(by['plugin-dyn-breaks'].ranges.map((r) => r.range), ['^5.0.0'])
    assert.strictEqual(by['plugin-dyn-breaks'].ranges[0].line, 3)
    assert.ok(by['plugin-dyn-breaks'].issues.some((i) => i.code === 'FST_ERR_PLUGIN_VERSION_MISMATCH'))
    assert.strictEqual(by['plugin-dyn-ok'].status, 'ok')
    assert.deepStrictEqual(by['plugin-dyn-ok'].ranges.map((r) => r.range), ['>=5'])
    assert.strictEqual(by['plugin-dyn-nopeer'], undefined)
    assert.deepStrictEqual(declaredRanges(path.join(root, 'node_modules/plugin-dyn-nopeer')), [])
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})

test('cli: markdown reports incompatible plugins and includes compatible plugins with --all', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'f6c-md-'))
  try {
    fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ name: 'app', dependencies: { 'plugin-five': '1', '@scope/plugin-wide': '1' } }))
    pkg(root, 'node_modules/plugin-five', { name: 'plugin-five', version: '2.0.0', dependencies: { 'fastify-plugin': '^5' } }, { 'index.js': fp('5.x') })
    pkg(root, 'node_modules/@scope/plugin-wide', { name: '@scope/plugin-wide', version: '1.0.0', dependencies: { 'fastify-plugin': '^5' } }, { 'index.js': fp('5.x || 6.x') })
    const args = [CLI, root, '--format', 'markdown']
    const md = execFileSync(process.execPath, args, { encoding: 'utf8' })
    assert.match(md, /^\| Plugin \| Installed version \| Declared range \| Verdict \| Index \|/m)
    assert.ok(md.includes('| plugin-five | 2.0.0 | 5.x | breaks | [Index](https://jesusborobia3.github.io/fastify6-check/#plugin-five) |'))
    assert.doesNotMatch(md, /plugin-wide/)
    const all = execFileSync(process.execPath, [...args, '--all'], { encoding: 'utf8' })
    assert.ok(all.includes('| @scope/plugin-wide | 1.0.0 | 5.x \\|\\| 6.x | ok | [Index](https://jesusborobia3.github.io/fastify6-check/#scope-plugin-wide) |'))
    assert.strictEqual(spawnSync(process.execPath, [...args, '--fail-on', 'error']).status, 1)
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})
