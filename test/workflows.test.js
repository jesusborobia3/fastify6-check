'use strict'
// Guards against the YAML mistake that made weekly.yml invalid at launch:
// a plain (unquoted, single-line) value containing ": " is a parse error.
const test = require('node:test')
const assert = require('node:assert')
const fs = require('node:fs')
const path = require('node:path')

const dir = path.join(__dirname, '..', '.github', 'workflows')
const files = fs.readdirSync(dir).filter((f) => f.endsWith('.yml')).map((f) => path.join(dir, f))
files.push(path.join(__dirname, '..', 'action.yml'))

test('no plain YAML scalar contains ": "', () => {
  for (const f of files) {
    fs.readFileSync(f, 'utf8').split('\n').forEach((line, i) => {
      const m = line.match(/^\s*(?:- )?[\w-]+: (.*)$/)
      if (!m) return
      const v = m[1].trim()
      if (/^[|>'"{[]/.test(v) || v.startsWith('${{')) return
      assert.ok(!/: /.test(v.replace(/\s+#.*$/, '')), `${path.basename(f)}:${i + 1} plain value with ": " (use a block scalar): ${v}`)
    })
  }
})
