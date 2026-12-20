'use strict'
// Finds `schema.body.content` and `schema.response[code].content` keys in the app's own code that
// Fastify 5 silently ignores and that Fastify 6 normalizes or rejects at startup
// (FST_ERR_SCH_CONTENT_INVALID_MEDIA_TYPE, fastify/fastify#7388).
const fs = require('fs')
const path = require('path')

const SKIP_DIRS = new Set(['node_modules', 'test', 'tests', '__tests__', 'dist', 'build', 'out', 'coverage', 'vendor', 'fixtures'])
const CODE = /\.(c|m)?(j|t)sx?$/
const NOT_CODE = /\.(test|spec)\.(c|m)?(j|t)sx?$|\.d\.(c|m)?ts$|\.min\.js$/
const MAX_FILES = 20000
const MAX_SIZE = 1024 * 1024

// Same grammar as fastify's lib/content-type.js.
const TOKEN = /^[\w!#$%&'*+.^`|~-]+$/
const PARAMS = /^(?:[ \t]*(?:[\w!#$%&'*+.^`|~-]+=(?:"(?:[\t !\x23-\x5b\x5d-\x7e\x80-\xff]|\\[\t\x20-\xff])*"|[\w!#$%&'*+.^`|~-]+)[ \t]*)?(?:;|$))*$/

// The media type Fastify 6 stores the key under, or null if it is not a valid one.
function essence (key) {
  const semi = key.indexOf(';')
  const head = semi < 0 ? key : key.slice(0, semi)
  const slash = head.indexOf('/')
  if (slash < 0) return null
  const type = head.slice(0, slash).trimStart()
  const sub = head.slice(slash + 1).trimEnd()
  if (!TOKEN.test(type) || !TOKEN.test(sub)) return null
  if (semi >= 0 && !PARAMS.test(key.slice(semi + 1))) return null
  return (type + '/' + sub).toLowerCase()
}

// Verdict for every key of one content map. `part` is 'body' or 'response'.
function judgeKeys (keys, part) {
  const seen = new Map()
  const out = []
  const ignored = part === 'body'
    ? 'Fastify 5 never matches this key, so requests of that type skip body validation'
    : 'Fastify 5 never matches this key, so the response schema is not applied and undeclared fields are sent'
  for (const { key, line } of keys) {
    const mt = essence(key)
    let reason = null
    if (!mt) reason = 'it is not a type/subtype media type'
    else if (mt.includes('*') && !(part === 'response' && mt === '*/*')) reason = 'wildcards are not supported there'
    else if (seen.has(mt)) reason = `it is the same media type as '${seen.get(mt)}'`
    if (reason) {
      out.push({ level: 'error', code: 'FST_ERR_SCH_CONTENT_INVALID_MEDIA_TYPE', key, line, part,
        message: `'${key}' in ${part} content: Fastify 6 refuses to start because ${reason}.` +
          (mt && mt === key && !mt.includes('*') ? '' : ` ${ignored}.`) })
      continue
    }
    seen.set(mt, key)
    if (mt !== key) {
      out.push({ level: 'warning', code: 'CONTENT_KEY_IGNORED', key, line, part,
        message: `'${key}' in ${part} content: ${ignored}. Fastify 6 will apply it. Write '${mt}'.` })
    }
  }
  return out
}

const ESC = { n: '\n', t: '\t', r: '\r' }
const REGEX_BEFORE = new Set(['(', ',', '=', ':', '[', '!', '&', '|', '?', '{', '}', ';', '>', '+', '-', '*', '%', '<', '~', '^'])
const REGEX_WORDS = new Set(['return', 'typeof', 'case', 'in', 'of', 'delete', 'void', 'throw', 'new', 'else', 'do', 'await', 'yield'])

// Enough of a JavaScript/TypeScript lexer to walk object literals.
function tokens (src) {
  const out = []
  const braces = [] // true when the brace closes a template substitution
  let i = 0; let line = 1
  const push = (t, v, l = line) => out.push({ t, v, line: l })
  function template () { // i is just after ` or the closing } of a substitution
    let v = ''
    for (; i < src.length; i++) {
      const c = src[i]
      if (c === '\\') { if (src[i + 1] === '\n') line++; v += src[++i]; continue }
      if (c === '\n') line++
      if (c === '`') { i++; return { v, open: false } }
      if (c === '$' && src[i + 1] === '{') { i += 2; return { v, open: true } }
      v += c
    }
    return { v, open: false }
  }
  while (i < src.length) {
    const c = src[i]
    if (c === '\n') { line++; i++; continue }
    if (/\s/.test(c)) { i++; continue }
    if (c === '/' && src[i + 1] === '/') { while (i < src.length && src[i] !== '\n') i++; continue }
    if (c === '/' && src[i + 1] === '*') {
      const e = src.indexOf('*/', i + 2)
      const end = e < 0 ? src.length : e + 2
      for (; i < end; i++) if (src[i] === '\n') line++
      continue
    }
    if (c === '"' || c === "'") {
      let v = ''; let j = i + 1
      for (; j < src.length && src[j] !== c && src[j] !== '\n'; j++) {
        if (src[j] === '\\') { j++; if (src[j] === '\n') line++; else v += ESC[src[j]] || src[j] } else v += src[j]
      }
      push('str', v); i = j + 1; continue
    }
    if (c === '`') {
      const l = line; i++
      const r = template()
      if (r.open) { push('tpl', '', l); braces.push(true); push('p', '${') } else push('str', r.v, l)
      continue
    }
    if (c === '{') { braces.push(false); push('p', c); i++; continue }
    if (c === '}') {
      i++
      if (braces.pop()) {
        push('p', '}')
        if (template().open) { braces.push(true); push('p', '${') }
      } else push('p', c)
      continue
    }
    if (c === '/') {
      const p = out[out.length - 1]
      if (!p || (p.t === 'p' && REGEX_BEFORE.has(p.v)) || (p.t === 'id' && REGEX_WORDS.has(p.v))) {
        let j = i + 1; let cls = false
        for (; j < src.length && src[j] !== '\n'; j++) {
          if (src[j] === '\\') j++
          else if (src[j] === '[') cls = true
          else if (src[j] === ']') cls = false
          else if (src[j] === '/' && !cls) break
        }
        if (src[j] === '/') { push('re', ''); i = j + 1; continue }
      }
      push('p', c); i++; continue
    }
    const w = /^[\w$\u0080-\uffff]+/.exec(src.slice(i, i + 200))
    if (w) { push('id', w[0]); i += w[0].length; continue }
    push('p', c); i++
  }
  return out
}

// Every { content: {...} } that sits under `body:` or under a status of `response:`.
function contentMaps (src) {
  const tk = tokens(src)
  const maps = []
  const stack = [] // { v, name, keys }
  for (let i = 0; i < tk.length; i++) {
    const t = tk[i]
    if (t.t === 'p' && (t.v === '{' || t.v === '[' || t.v === '(' || t.v === '${')) {
      let name = null
      const a = tk[i - 1]; const b = tk[i - 2]
      if (t.v === '{' && a && b && a.t === 'p' && a.v === ':') {
        if (b.t === 'id' || b.t === 'str') name = b.v
        else if (b.t === 'p' && b.v === ']') name = '[computed]'
      }
      const f = { v: t.v, name, part: null, keys: [] }
      if (name === 'content') {
        const up = stack[stack.length - 1]; const up2 = stack[stack.length - 2]
        if (up && up.v === '{' && up.name === 'body') f.part = 'body'
        else if (up && up.v === '{' && up.name != null && up2 && up2.v === '{' && up2.name === 'response') f.part = 'response'
      }
      stack.push(f)
      if (f.part) maps.push(f)
      continue
    }
    if (t.t === 'p' && (t.v === '}' || t.v === ']' || t.v === ')')) { stack.pop(); continue }
    const top = stack[stack.length - 1]
    if (top && top.part && (t.t === 'str' || t.t === 'id')) {
      const prev = tk[i - 1]; const next = tk[i + 1]
      const start = prev.t === 'p' && (prev.v === '{' || prev.v === ',')
      const value = tk[i + 2]
      // `type: 'string'` is a plain schema, not a content map: Fastify 5 already rejects that one.
      if (start && next && next.t === 'p' && next.v === ':' && value && value.t !== 'str') top.keys.push({ key: t.v, line: t.line })
    }
  }
  return maps.map(({ part, keys }) => ({ part, keys }))
}

function checkSource (src) {
  if (!/\bcontent\b/.test(src) || !/\b(body|response)\b/.test(src)) return []
  return contentMaps(src).flatMap((m) => judgeKeys(m.keys, m.part))
}

function codeFiles (dir, out = []) {
  let ents
  try { ents = fs.readdirSync(dir, { withFileTypes: true }) } catch { return out }
  for (const e of ents) {
    if (out.length >= MAX_FILES) break
    const p = path.join(dir, e.name)
    if (e.isDirectory()) {
      if (!SKIP_DIRS.has(e.name) && !e.name.startsWith('.')) codeFiles(p, out)
    } else if (e.isFile() && CODE.test(e.name) && !NOT_CODE.test(e.name)) out.push(p)
  }
  return out
}

function scanContentKeys (root) {
  const out = []
  for (const f of codeFiles(root)) {
    let src
    try { if (fs.statSync(f).size > MAX_SIZE) continue; src = fs.readFileSync(f, 'utf8') } catch { continue }
    for (const i of checkSource(src)) out.push({ ...i, file: path.relative(root, f).split(path.sep).join('/') })
  }
  return out
}

module.exports = { scanContentKeys, checkSource, contentMaps, judgeKeys, essence }
