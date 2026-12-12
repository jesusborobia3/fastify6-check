'use strict'
const test = require('node:test')
const assert = require('node:assert')
const fs = require('fs')
const os = require('os')
const path = require('path')
const { changes, direction, append } = require('../index/events')
const { html, rss, anchor, cleanError, build } = require('../index/site')
const { render } = require('../bin/fastify6-check')

const row = (name, verdict, extra = {}) => ({ name, section: 'community', version: '1.0.0', published: '2026-01-01T00:00:00Z', ranges: ['5.x'], peer: '^5', verdict, ...extra })
const idx = (plugins, generated = '2026-12-11T00:00:00Z') => ({ generated, source: 'https://example.com/Ecosystem.md', target: '6.0.0', fastifyLatest: '5.12.9', fastifyNext: '6.0.0-alpha.7', plugins })

test('changes: nothing on the first run', () => {
  assert.deepStrictEqual(changes(null, idx([row('a', 'breaks')])), [])
  assert.deepStrictEqual(changes(idx([]), idx([row('a', 'breaks')])), [])
})

test('changes: release, retest and added', () => {
  const old = idx([row('a', 'breaks'), row('b', 'unchecked'), row('c', 'ok')])
  const now = idx([row('a', 'ok', { version: '2.0.0' }), row('b', 'breaks'), row('c', 'ok'), row('d', 'peer-only')], '2026-12-15T04:00:00Z')
  const ev = changes(old, now)
  assert.deepStrictEqual(ev.map((e) => [e.name, e.kind, e.from, e.to]), [
    ['a', 'release', 'breaks', 'ok'], ['b', 'retest', 'unchecked', 'breaks'], ['d', 'added', null, 'peer-only']
  ])
  assert.strictEqual(ev[0].prevVersion, '1.0.0')
  assert.strictEqual(ev[0].date, '2026-12-15T04:00:00Z')
})

test('direction ranks ok above breaks', () => {
  assert.strictEqual(direction('breaks', 'ok'), 'better')
  assert.strictEqual(direction('ok', 'peer-only'), 'worse')
  assert.strictEqual(direction(null, 'ok'), 'added')
})

test('append keeps newest first and caps the list', () => {
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'f6-')), 'events.json')
  append(f, [{ n: 1 }])
  const all = append(f, [{ n: 2 }, { n: 3 }], 2)
  assert.deepStrictEqual(all, [{ n: 2 }, { n: 3 }])
})

test('anchor matches the CLI link', () => {
  assert.strictEqual(anchor('@fastify/cors'), 'fastify-cors')
  assert.strictEqual(anchor('fastify-x'), 'fastify-x')
  const res = { fastify: '5.12.9', target: '6.0.0', plugins: [{ name: '@fastify/cors', version: '11.0.0', status: 'breaks', direct: true, ranges: [], issues: [{ level: 'error', message: 'x' }] }] }
  const out = render(res, { format: 'text', dir: '.', all: false })
  assert.match(out, /index: https:\/\/jesusborobia3\.github\.io\/fastify6-check\/#fastify-cors/)
})

test('cleanError strips local paths', () => {
  assert.strictEqual(cleanError("ERR_MODULE_NOT_FOUND: Cannot find module 'node_modules/x/dist/plugin.js' imported from /home/runner/work/f/f/index/pr"), "ERR_MODULE_NOT_FOUND: Cannot find module 'node_modules/x/dist/plugin.js' imported from <path>")
  assert.strictEqual(cleanError('Cannot require /home/agent/x/probe/node_modules/nanoid/index.js'), 'Cannot require node_modules/nanoid/index.js')
})

test('html: rows, counts, escaping and anchors', () => {
  const page = html(idx([
    row('@fastify/cors', 'breaks', { section: 'core', probe: { sim: 'mismatch', real: 'loads', fastify: '6.0.0-alpha.7', error: 'expected <5.x>' } }),
    row('old-plugin', 'breaks', { brokenNow: true, ranges: ['3.x'] }),
    row('fine', 'ok')
  ]), [], Date.parse('2026-12-11'))
  assert.match(page, /<tr id="fastify-cors" data-v="breaks" data-s="core"/)
  assert.match(page, /Core: <b>1<\/b> of 1/)
  assert.match(page, /Community: <b>1<\/b> of 2/)
  assert.match(page, /fails on Fastify 5 too/)
  assert.match(page, /expected &lt;5\.x&gt;/)
  assert.match(page, /Load-tested so far: 1; 1 threw/)
  assert.ok(!page.includes('<5.x>'))
})

test('rss: one item per event with anchor link', () => {
  const x = rss([{ date: '2026-12-15T04:00:00Z', name: '@fastify/cors', from: 'breaks', to: 'ok', version: '12.0.0', prevVersion: '11.0.0', kind: 'release' }], idx([]))
  assert.match(x, /<title>@fastify\/cors: Breaks → Accepts 6 \(11\.0\.0 → 12\.0\.0\)<\/title>/)
  assert.match(x, /fastify6-check\/#fastify-cors<\/link>/)
  assert.match(x, /<category>better<\/category>/)
})

test('build writes the site from the real data', () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'f6s-'))
  const r = build(path.join(__dirname, '..', 'data'), out)
  assert.ok(r.plugins > 150)
  for (const f of ['index.html', 'feed.xml', 'index.json', 'events.json', '.nojekyll']) assert.ok(fs.existsSync(path.join(out, f)), f)
  const page = fs.readFileSync(path.join(out, 'index.html'), 'utf8')
  assert.ok(!page.includes('/home/'), 'no local paths in the page')
})
