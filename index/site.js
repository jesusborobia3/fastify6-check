#!/usr/bin/env node
'use strict'
// Builds the static site from data/index.json and data/events.json:
//   site/index.html  - table of the Ecosystem.md plugins, filters, search, #<name> anchors
//   site/feed.xml    - RSS of verdict changes between weekly runs
//   site/index.json, site/events.json - the raw data
// Usage: node index/site.js [dataDir] [outDir]
const fs = require('fs')
const path = require('path')
const { direction } = require('./events')

const REPO = 'https://github.com/jesusborobia3/fastify6-check'
const SITE = 'https://jesusborobia3.github.io/fastify6-check/'
const V6_GUIDE = 'https://github.com/fastify/fastify/blob/main/docs/Guides/Migration-Guide-V6.md'
const CHECK_SRC = 'https://github.com/fastify/fastify/blob/main/lib/plugin-utils.js'

const LABEL = { breaks: 'Breaks', 'peer-only': 'Peer range only', unchecked: 'Not checked', ok: 'Accepts 6' }
const HELP = {
  breaks: 'no declared fastify-plugin range accepts 6.0.0: register() throws FST_ERR_PLUGIN_VERSION_MISMATCH',
  'peer-only': 'the code accepts 6.0.0, but peerDependencies.fastify does not, so npm install fails with ERESOLVE',
  unchecked: 'the plugin declares no fastify range, so Fastify will not check it (it may still break on API changes)',
  ok: 'a declared range accepts 6.0.0 (API changes are not tested)'
}
const SIM = {
  mismatch: 'throws FST_ERR_PLUGIN_VERSION_MISMATCH',
  loads: 'registers',
  'version-ok': 'passes the version check',
  'import-error': 'cannot be imported',
  crash: 'crashed',
  'install-error': 'fails to install',
  missing: 'not installable'
}

function esc (s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])
}

// Anchor id for a package name: "@fastify/cors" -> "fastify-cors". The CLI links to the same id.
function anchor (name) {
  return String(name).replace(/^@/, '').replace(/[^A-Za-z0-9._-]+/g, '-')
}

// Probe errors can carry the absolute path of the machine that ran them.
function cleanError (e) {
  return String(e || '').replace(/(\/[^\s'"]*)?\/node_modules\//g, 'node_modules/')
    .replace(/\/(?:home|tmp|Users|root|var|private)\/[^\s'"]*/g, '<path>').slice(0, 220)
}

function age (iso, now) {
  if (!iso) return ''
  const years = (now - Date.parse(iso)) / (365.25 * 864e5)
  return years >= 2 ? `${Math.floor(years)} y old` : ''
}

function probeCell (p) {
  const pr = p.probe
  if (!pr) return '<small class="muted">not load-tested yet</small>'
  const err = pr.error ? `<br><small class="err">${esc(cleanError(pr.error))}</small>` : ''
  return `as 6.0.0: ${esc(SIM[pr.sim] || pr.sim)}<br><small>on ${esc(pr.fastify)}: ${esc(SIM[pr.real] || pr.real)}</small>${err}`
}

function row (p, now) {
  const id = anchor(p.name)
  const npm = `https://www.npmjs.com/package/${p.name}`
  const repo = p.repo ? ` · <a href="${esc(p.repo)}">repo</a>` : ''
  const old = age(p.published, now)
  const flags = []
  if (p.brokenNow) flags.push('<span class="flag" title="its range already excludes the current Fastify 5">fails on Fastify 5 too</span>')
  if (p.deprecated) flags.push('<span class="flag">deprecated on npm</span>')
  if (p.next) flags.push(`<span class="nx" title="prerelease newer than latest">next: ${esc(p.next)}</span>`)
  return `<tr id="${esc(id)}" data-v="${esc(p.verdict)}" data-s="${esc(p.section)}" data-name="${esc(p.name.toLowerCase())}">
<td><a href="#${esc(id)}">#</a> <a href="${esc(npm)}">${esc(p.name)}</a>${repo}<br><small>${esc(p.version)} · ${esc((p.published || '').slice(0, 10))}${old ? ` <span class="muted">(${old})</span>` : ''}</small></td>
<td>${esc(p.section)}</td>
<td><span class="st ${esc(p.verdict)}" title="${esc(HELP[p.verdict] || '')}">${esc(LABEL[p.verdict] || p.verdict)}</span>${flags.length ? '<br>' + flags.join(' ') : ''}</td>
<td>${(p.ranges || []).map((r) => `<code>${esc(r)}</code>`).join('<br>') || '<span class="muted">none</span>'}</td>
<td><code>${esc(p.peer || '—')}</code></td>
<td>${probeCell(p)}</td>
</tr>`
}

function count (plugins, f) {
  return plugins.filter(f).length
}

function html (idx, events, now = Date.now()) {
  const plugins = [...(idx.plugins || [])].sort((a, b) => (a.section === b.section ? a.name.localeCompare(b.name) : a.section === 'core' ? -1 : 1))
  const core = plugins.filter((p) => p.section === 'core')
  const comm = plugins.filter((p) => p.section !== 'core')
  const tested = count(plugins, (p) => p.probe)
  const confirmed = count(plugins, (p) => p.probe && p.probe.sim === 'mismatch')
  const order = ['breaks', 'peer-only', 'unchecked', 'ok']
  const vbtn = ['all', ...order].map((v) => `<button data-f="${v}">${v === 'all' ? 'All' : esc(LABEL[v])} (${v === 'all' ? plugins.length : count(plugins, (p) => p.verdict === v)})</button>`).join(' ')
  const recent = (events || []).slice(0, 10).map((e) => `<li>${esc(e.date.slice(0, 10))} <a href="#${esc(anchor(e.name))}">${esc(e.name)}</a>: ${esc(e.from ? LABEL[e.from] || e.from : 'new')} → ${esc(LABEL[e.to] || e.to)}</li>`).join('')
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Fastify 6 plugin check: which Ecosystem.md plugins will register on 6.0.0</title>
<meta name="description" content="The ${plugins.length} plugins of Fastify's Ecosystem.md, checked against Fastify 6.0.0: declared fastify-plugin range, peer range and a load test with fastify@next.">
<link rel="alternate" type="application/rss+xml" title="Fastify 6 plugin verdict changes" href="feed.xml">
<style>
body{font:15px/1.45 system-ui,sans-serif;max-width:1150px;margin:2em auto;padding:0 1em;color:#222}
table{border-collapse:collapse;width:100%}th,td{border-bottom:1px solid #ddd;padding:.4em;vertical-align:top;text-align:left}
.st{padding:.1em .4em;border-radius:3px;white-space:nowrap}.ok{background:#d9f2d9}.peer-only{background:#fff1c2}.unchecked{background:#eee}.breaks{background:#f7c6c6}
.flag{color:#b00;font-size:85%}.nx{color:#06c;font-size:85%}.muted{color:#777}.err{color:#8a5a00;word-break:break-word}
button{margin:.1em;cursor:pointer}button.on{font-weight:bold}tr:target{outline:2px solid #36c}input,select{padding:.3em}code{font-size:90%}
/* phones: one card per row instead of a table wider than the screen */
@media (max-width:700px){thead{display:none}table,tbody,tr,td{display:block}tr[hidden]{display:none}tr{border-bottom:1px solid #8886;padding:.6em 0}td,td.n,td.num{border:0;padding:.1em 0;text-align:left;overflow-wrap:anywhere}td:empty{display:none}td:nth-child(4):not(:empty)::before{content:"Declared range: ";font-size:85%;opacity:.7}td:nth-child(5):not(:empty)::before{content:"peerDependencies.fastify: ";font-size:85%;opacity:.7}td:nth-child(6):not(:empty)::before{content:"Load test: ";font-size:85%;opacity:.7}}
</style></head><body>
<h1>Fastify 6 plugin check</h1>
<p>While Fastify 6 is in alpha, plugins that declare <code>fastify: '5.x'</code> load anyway
(<a href="${CHECK_SRC}">checkVersion</a> skips prereleases). On the final <code>6.0.0</code> they throw
<code>FST_ERR_PLUGIN_VERSION_MISMATCH</code> and the app does not start. This page checks every plugin in
<a href="${esc(idx.source)}">Ecosystem.md</a> against <code>${esc(idx.target)}</code>: the range in its published code,
its <code>peerDependencies.fastify</code>, and a load test with <code>fastify@${esc(idx.fastifyNext || 'next')}</code>
reporting itself as 6.0.0. Updated weekly; last run ${esc((idx.generated || '').slice(0, 10))}.</p>
<p>Core: <b>${count(core, (p) => p.verdict === 'breaks')}</b> of ${core.length} would not register today.
Community: <b>${count(comm, (p) => p.verdict === 'breaks')}</b> of ${comm.length}, and
<b>${count(plugins, (p) => p.brokenNow)}</b> already exclude Fastify ${esc(idx.fastifyLatest)}.
Load-tested so far: ${tested}; ${confirmed} threw the mismatch error as predicted.</p>
<p><small>Core plugins will most likely get a release for 6.0.0; the problem is community plugins nobody updates.
"Accepts 6" only covers the version check, not the <a href="${V6_GUIDE}">API changes</a>.
Check your own app: <code>npx github:jesusborobia3/fastify6-check</code> or the <a href="${REPO}#github-action">GitHub Action</a>.
Wrong row? <a href="${REPO}/issues">Open an issue</a>. · <a href="feed.xml">RSS of changes</a> · <a href="index.json">JSON</a></small></p>
${recent ? `<h2>Recent changes</h2><ul>${recent}</ul>` : ''}
<p>${vbtn} <select id="sec" aria-label="Section"><option value="all">core + community</option><option value="core">core</option><option value="community">community</option></select>
<input id="q" type="search" placeholder="Filter by name" aria-label="Filter by name"></p>
<table><thead><tr><th>Plugin</th><th>Section</th><th>Verdict</th><th>Declared range</th><th>peerDependencies.fastify</th><th>Load test</th></tr></thead>
<tbody>
${plugins.map((p) => row(p, now)).join('\n')}
</tbody></table>
<script>
(function(){var f='all',q=document.getElementById('q'),sec=document.getElementById('sec'),rows=[].slice.call(document.querySelectorAll('tbody tr')),bs=[].slice.call(document.querySelectorAll('button[data-f]'));
function apply(){var t=q.value.trim().toLowerCase(),s=sec.value;rows.forEach(function(r){r.hidden=!((f==='all'||r.dataset.v===f)&&(s==='all'||r.dataset.s===s)&&(!t||r.dataset.name.indexOf(t)>=0));});bs.forEach(function(b){b.className=b.dataset.f===f?'on':'';});}
bs.forEach(function(b){b.onclick=function(){f=b.dataset.f;apply();};});q.oninput=apply;sec.onchange=apply;apply();})();
</script>
<script data-goatcounter="https://jesusbs14.goatcounter.com/count" async src="https://gc.zgo.at/count.js"></script>
</body></html>
`
}

function rss (events, idx) {
  const items = (events || []).slice(0, 50).map((e) => {
    const what = e.kind === 'added'
      ? `added to Ecosystem.md (${LABEL[e.to] || e.to})`
      : `${LABEL[e.from] || e.from} → ${LABEL[e.to] || e.to}${e.kind === 'release' ? ` (${e.prevVersion} → ${e.version})` : ' (load test)'}`
    return `<item><title>${esc(`${e.name}: ${what}`)}</title><link>${esc(`${SITE}#${anchor(e.name)}`)}</link><guid isPermaLink="false">${esc(`${e.name}@${e.version}:${e.to}:${e.date}`)}</guid><pubDate>${new Date(e.date).toUTCString()}</pubDate><category>${esc(direction(e.from, e.to))}</category></item>`
  }).join('\n')
  return `<?xml version="1.0" encoding="utf-8"?>
<rss version="2.0"><channel>
<title>Fastify 6 plugin check: verdict changes</title>
<link>${SITE}</link>
<description>A plugin from Fastify's Ecosystem.md changed verdict for Fastify 6.0.0 (new release, peer range or load test). Last run ${esc((idx.generated || '').slice(0, 10))}.</description>
${items}
</channel></rss>
`
}

function build (dataDir, outDir) {
  const idx = JSON.parse(fs.readFileSync(path.join(dataDir, 'index.json'), 'utf8'))
  let events = []
  try { events = JSON.parse(fs.readFileSync(path.join(dataDir, 'events.json'), 'utf8')) } catch { /* none yet */ }
  fs.mkdirSync(outDir, { recursive: true })
  fs.writeFileSync(path.join(outDir, 'index.html'), html(idx, events))
  fs.writeFileSync(path.join(outDir, 'feed.xml'), rss(events, idx))
  fs.writeFileSync(path.join(outDir, 'index.json'), JSON.stringify(idx))
  fs.writeFileSync(path.join(outDir, 'events.json'), JSON.stringify(events))
  fs.writeFileSync(path.join(outDir, '.nojekyll'), '')
  return { plugins: (idx.plugins || []).length, events: events.length }
}

if (require.main === module) {
  const root = path.join(__dirname, '..')
  const [dataDir = path.join(root, 'data'), outDir = path.join(root, 'site')] = process.argv.slice(2)
  console.log(build(dataDir, outDir))
}

module.exports = { build, html, rss, anchor, esc, cleanError, LABEL }
