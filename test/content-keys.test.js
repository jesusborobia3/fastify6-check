'use strict'
const test = require('node:test')
const assert = require('node:assert')
const fs = require('fs')
const os = require('os')
const path = require('path')
const { spawnSync } = require('child_process')
const { checkSource, judgeKeys, scanContentKeys, essence } = require('../src/content-keys')

const CLI = path.join(__dirname, '..', 'bin', 'fastify6-check.js')
const levels = (part, ...keys) => judgeKeys(keys.map((key) => ({ key, line: 1 })), part).map((i) => i.level)

// Measured on 2026-12-20 against fastify 5.12.10 and fastify main (#7388).
test('verdicts match what Fastify does', () => {
  for (const part of ['body', 'response']) {
    assert.deepStrictEqual(levels(part, 'application/json'), [])
    for (const k of ['Application/JSON', 'application/json; charset=utf-8', ' application/json ']) assert.deepStrictEqual(levels(part, k), ['warning'], k)
    for (const k of ['application/*', 'json', 'application/json; charset', '']) assert.deepStrictEqual(levels(part, k), ['error'], k)
    assert.deepStrictEqual(levels(part, 'application/json', 'Application/JSON'), ['error'])
  }
  assert.deepStrictEqual(levels('body', '*/*'), ['error'])
  assert.deepStrictEqual(levels('response', '*/*'), [])
  assert.strictEqual(essence('text/plain; a="x;y"'), 'text/plain')
})

test('finds the keys in real-looking code, with their line', () => {
  const src = `const re = /[/'"]{2}/g // body: { content: { 'a/*': 1 } }
const t = \`\${f({ a: '}' })} body: {\`
app.post<{ Body: string }>(\`/x/\${id}\`, {
  schema: {
    body: { content: {
      'application/json; charset=utf-8': { schema: Type.Object({ 'x/*': Type.String() }) },
      "multipart/*": { schema: { type: 'object' } }
    } },
    response: {
      200: { description: 'ok', content: { 'image/*': { schema: {} }, '*/*': { schema: {} } } },
      '4xx': { content: { 'Application/Problem+JSON': { schema: P } } }
    }
  }
}, h)`
  assert.deepStrictEqual(checkSource(src).map((i) => [i.line, i.level, i.part, i.key]), [
    [6, 'warning', 'body', 'application/json; charset=utf-8'],
    [7, 'error', 'body', 'multipart/*'],
    [10, 'error', 'response', 'image/*'],
    [11, 'warning', 'response', 'Application/Problem+JSON']
  ])
})

test('leaves other objects called content alone', () => {
  for (const src of [
    "const doc = { requestBody: { content: { '*/*': {} } }, responses: { 200: { content: { 'image/*': {} } } } }",
    "const s = { response: { 200: { type: 'object', properties: { content: { 'a/*': {} } } } } }",
    "const s = { response: { 200: { content: { type: 'string' } } } }",
    "const s = { body: { type: 'object', properties: { content: { type: 'string' } } } }",
    "send({ body: { content: 'a/*' }, response: { content: { 'x/*': {} } } })"
  ]) assert.deepStrictEqual(checkSource(src), [], src)
})

test('CLI reports the keys, skips tests and node_modules, and honours --fail-on', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'f6k-'))
  const bad = "app.post('/', { schema: { body: { content: { '*/*': { schema: {} } } } } }, h)\n"
  for (const f of ['src/a.ts', 'test/b.js', 'src/c.test.ts', 'node_modules/x/i.js', 'dist/a.js']) {
    fs.mkdirSync(path.join(root, path.dirname(f)), { recursive: true })
    fs.writeFileSync(path.join(root, f), '\n' + bad)
  }
  fs.writeFileSync(path.join(root, 'package.json'), '{}')
  assert.deepStrictEqual(scanContentKeys(root).map((i) => i.file + ':' + i.line), ['src/a.ts:2'])
  const run = (...a) => spawnSync(process.execPath, [CLI, root, ...a], { encoding: 'utf8' })
  assert.match(run().stdout, /ERROR +src\/a\.ts:2/)
  assert.strictEqual(run().status, 0)
  assert.strictEqual(run('--fail-on', 'error').status, 1)
  assert.match(run('--format', 'github').stdout, /^::error file=.*src\/a\.ts,line=2,title=/m)
  assert.match(run('--format', 'markdown').stdout, /src\/a\.ts:2 \| body \| \\\*\/\\\* \| error/)
  assert.strictEqual(JSON.parse(run('--format', 'json').stdout).contentKeys.length, 1)
})

test('the README only tells people to run commands that exist', () => {
  const md = fs.readFileSync(path.join(__dirname, '..', 'README.md'), 'utf8')
  // The package is not on npm, so a bare `npx fastify6-check` fails (or runs someone else's package).
  assert.doesNotMatch(md, /npx fastify6-check/)
})
