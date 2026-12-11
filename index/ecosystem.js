'use strict'
// Reads docs/Guides/Ecosystem.md from the Fastify repo and returns its plugin list.

const ECOSYSTEM_URL = 'https://raw.githubusercontent.com/fastify/fastify/main/docs/Guides/Ecosystem.md'

// "- [`name`](https://repo) description" at the start of a list item.
const ITEM_RE = /^- \[`([^`]+)`\]\(([^)\s]+)\)/

function parseEcosystem (md) {
  const out = []
  const seen = new Set()
  let section = null
  for (const line of md.split('\n')) {
    const h = /^#{2,4}\s+\[?([A-Za-z ]+?)\]?(\(|$)/.exec(line.trim())
    if (h) {
      const t = h[1].trim().toLowerCase()
      if (t === 'core') section = 'core'
      else if (t === 'community') section = 'community'
      else if (t.startsWith('community tools')) section = 'tools'
      continue
    }
    const m = ITEM_RE.exec(line)
    if (!m || !section) continue
    const name = m[1].trim()
    // Only things that look like npm package names.
    if (!/^(@[a-z0-9][\w.-]*\/)?[a-z0-9][\w.-]*$/i.test(name)) continue
    if (seen.has(name)) continue
    seen.add(name)
    out.push({ name, section, repo: m[2] })
  }
  return out
}

module.exports = { parseEcosystem, ECOSYSTEM_URL }
