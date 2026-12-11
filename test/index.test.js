'use strict'
const test = require('node:test')
const assert = require('node:assert')
const { parseEcosystem } = require('../index/ecosystem')
const { verdict, summarize, pickNext, newer } = require('../index/build')
const { parseLine, crashLine, missingPackage } = require('../index/probe')
const { diff } = require('../index/watch')

const MD = `## Ecosystem

#### [Core](#core)

- [\`@fastify/cors\`](https://github.com/fastify/fastify-cors) Enables
  CORS.
- [\`@fastify/cors\`](https://github.com/fastify/fastify-cors) duplicated line.

#### [Community](#community)

> ℹ️ Note:
> Fastify community plugins are part of the Fastify ecosystem.

- [\`oas-fastify\`](https://github.com/readmeio/oas) OpenAPI.
- [\`Not A Package!\`](https://example.com) skipped.
- [\`@scope/fastify-x\`](https://github.com/scope/x) scoped.

#### [Community Tools](#community-tools)

- [\`fastify-cli\`](https://github.com/fastify/fastify-cli) a tool.
`

test('parseEcosystem reads sections and dedupes', () => {
  const r = parseEcosystem(MD)
  assert.deepStrictEqual(r.map((x) => [x.name, x.section]), [
    ['@fastify/cors', 'core'], ['oas-fastify', 'community'], ['@scope/fastify-x', 'community'], ['fastify-cli', 'tools']
  ])
  assert.strictEqual(r[0].repo, 'https://github.com/fastify/fastify-cors')
})

test('verdict: the load test wins when it is conclusive', () => {
  assert.strictEqual(verdict({ status: 'ok' }, null), 'ok')
  assert.strictEqual(verdict({ status: 'unchecked' }, { sim: 'mismatch' }), 'breaks')
  assert.strictEqual(verdict({ status: 'breaks' }, { sim: 'loads' }), 'ok')
  assert.strictEqual(verdict({ status: 'breaks', peerBlocks: true }, { sim: 'version-ok' }), 'peer-only')
  assert.strictEqual(verdict({ status: 'breaks' }, { sim: 'import-error' }), 'breaks')
  assert.strictEqual(verdict({ status: 'ok' }, { sim: 'crash' }), 'ok')
})

test('summarize counts by section and verdict', () => {
  assert.deepStrictEqual(summarize([{ section: 'core', verdict: 'breaks' }, { section: 'core', verdict: 'breaks' }, { section: 'community', verdict: 'ok' }]),
    { 'core:breaks': 2, 'community:ok': 1 })
})

test('pickNext ignores tags that are not newer than latest', () => {
  assert.strictEqual(pickNext({ 'dist-tags': { latest: '5.1.0', next: '6.0.0-alpha.1' } }, '5.1.0'), '6.0.0-alpha.1')
  assert.strictEqual(pickNext({ 'dist-tags': { latest: '0.9.0', next: '0.0.0-next-2026' } }, '0.9.0'), null)
  assert.strictEqual(pickNext({ 'dist-tags': { latest: '2.0.0' } }, '2.0.0'), null)
  assert.strictEqual(newer('1.0.0', '1.0.0-rc.9'), true)
})

test('probe output parsing', () => {
  assert.deepStrictEqual(parseLine('noise\n{"real":"loads","sim":"mismatch"}\n'), { real: 'loads', sim: 'mismatch' })
  assert.strictEqual(parseLine('nothing'), null)
  const stderr = '/x/fastify/lib/schemas.js:23\n  const s = ...\n\nTypeError: Cannot read properties of undefined\n    at foo\n\nNode.js v22.24.0\n'
  assert.strictEqual(crashLine(stderr), 'TypeError: Cannot read properties of undefined')
  assert.strictEqual(crashLine('only\nNode.js v22.0.0'), 'only')
  assert.strictEqual(crashLine(''), 'no output')
})

test('missingPackage extracts the package to add', () => {
  assert.strictEqual(missingPackage("MODULE_NOT_FOUND: Cannot find module 'awilix'\nRequire stack:"), 'awilix')
  assert.strictEqual(missingPackage("Cannot find module '@elastic/elasticsearch/lib/x'"), '@elastic/elasticsearch')
  assert.strictEqual(missingPackage("ERR_MODULE_NOT_FOUND: Cannot find package 'ravendb' imported from /a"), 'ravendb')
  assert.strictEqual(missingPackage("Cannot find module './local'"), null)
  assert.strictEqual(missingPackage('TypeError: x'), null)
})

test('watch diff', () => {
  const a = { pluginUtils: 'a', migrationGuideV6: null, latest: '5.12.9', next: '6.0.0-alpha.7' }
  assert.deepStrictEqual(diff(null, a), [])
  assert.deepStrictEqual(diff(a, { ...a }), [])
  const c = diff(a, { pluginUtils: 'b', migrationGuideV6: 'h', latest: '6.0.0', next: '6.0.0-alpha.7' })
  assert.strictEqual(c.length, 3)
  assert.match(c[2], /latest is now 6\.0\.0/)
  assert.strictEqual(diff(a, { ...a, latest: '5.13.0' }).length, 0)
})
