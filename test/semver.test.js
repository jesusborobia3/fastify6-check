'use strict'
const test = require('node:test')
const assert = require('node:assert')
const { satisfies, validRange } = require('../src/semver')
// Expected values generated with the real `semver` package (the one Fastify uses).
const cases = require('./semver-cases.json')

test('matches the semver package on every saved case', () => {
  const wrong = cases.filter(([r, v, exp]) => satisfies(v, r) !== exp)
  assert.deepStrictEqual(wrong, [])
})

test('ranges that matter for Fastify 6', () => {
  assert.strictEqual(satisfies('6.0.0', '5.x'), false)
  assert.strictEqual(satisfies('6.0.0', '>=4'), true)
  assert.strictEqual(satisfies('6.0.0', '5.x || 6.x'), true)
  assert.strictEqual(satisfies('5.12.8', '4.x'), false)
})

test('validRange', () => {
  assert.ok(validRange('5.x'))
  assert.ok(validRange('>=4 <6'))
  assert.ok(!validRange('foo'))
  assert.ok(!validRange(''))
})
