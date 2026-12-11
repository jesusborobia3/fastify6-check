'use strict'
// Watches the upstream facts this tool relies on and reports what changed:
//  - lib/plugin-utils.js on fastify main (the version check and its prerelease escape hatch)
//  - whether docs/Guides/Migration-Guide-V6.md exists yet
//  - fastify's "latest" and "next" dist-tags (6.0.0 final is the big one)
// Writes data/watch.json and, if anything changed, data/watch-changes.md
// (the weekly workflow turns that file into an issue).

const fs = require('fs')
const path = require('path')
const crypto = require('crypto')

const DATA = path.join(__dirname, '..', 'data')
const RAW = 'https://raw.githubusercontent.com/fastify/fastify/main/'
const UA = { 'user-agent': 'fastify6-check-index (+https://github.com/jesusborobia3/fastify6-check)' }

async function fetchText (url) {
  const r = await fetch(url, { headers: UA, signal: AbortSignal.timeout(30000) })
  if (r.status === 404) return null
  if (!r.ok) throw new Error(`${r.status} ${url}`)
  return r.text()
}

const sha = (s) => s == null ? null : crypto.createHash('sha256').update(s).digest('hex')

function diff (prev, cur) {
  const out = []
  if (!prev) return out
  if (prev.pluginUtils !== cur.pluginUtils) out.push('`lib/plugin-utils.js` changed on fastify main. Check that `checkVersion` still skips 5.x plugins only during prereleases, and that the CLI verdicts still hold.')
  if (prev.migrationGuideV6 !== cur.migrationGuideV6) out.push(cur.migrationGuideV6 ? 'The V6 migration guide is published (or changed): https://github.com/fastify/fastify/blob/main/docs/Guides/Migration-Guide-V6.md' : 'The V6 migration guide is gone from main.')
  if (prev.latest !== cur.latest && /^6\./.test(cur.latest)) out.push(`fastify@latest is now ${cur.latest}. Plugins marked BREAKS now fail for anyone who upgrades; update the README and the site banner.`)
  if (prev.next !== cur.next) out.push(`fastify@next moved from ${prev.next} to ${cur.next}. The load test will re-run every plugin against it.`)
  return out
}

async function main () {
  const meta = JSON.parse(await fetchText('https://registry.npmjs.org/fastify'))
  const cur = {
    checked: new Date().toISOString(),
    pluginUtils: sha(await fetchText(RAW + 'lib/plugin-utils.js')),
    migrationGuideV6: sha(await fetchText(RAW + 'docs/Guides/Migration-Guide-V6.md')),
    latest: meta['dist-tags'].latest,
    next: meta['dist-tags'].next || null
  }
  const file = path.join(DATA, 'watch.json')
  const prev = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null
  const changes = diff(prev, cur)
  fs.mkdirSync(DATA, { recursive: true })
  fs.writeFileSync(file, JSON.stringify(cur, null, 1) + '\n')
  const md = path.join(DATA, 'watch-changes.md')
  if (changes.length) {
    fs.writeFileSync(md, changes.map((c) => '- ' + c).join('\n') + '\n')
    console.log(changes.join('\n'))
  } else if (fs.existsSync(md)) fs.rmSync(md)
}

if (require.main === module) main().catch((e) => { console.error(e); process.exit(1) })

module.exports = { diff }
