'use strict'
// node clients/guest_report.cjs < thread-1793.json
// Full public CAMPFIRE thread on stdin. No network, persistence or guest details.
const GuestFeed = require('../site/guest-feed.js')
const MiB = 1024 * 1024
const day = 86400000

function contributions(entries) {
  const clients = {openclaw:0, hermes:0, other:0}
  for (const {client} of entries) clients[client]++
  return {accepted:entries.length, clients}
}

function recent(entries, start) {
  // A new reply can refer to an older parent or an alias's earlier visit.
  // Limit events to the window, but keep the earlier context for both checks.
  const authors = new Map(), first = new Map()
  const aliases = new Set(), returning = new Set(), current = []
  let interactions = 0
  for (const entry of entries) {
    const {id,alias,parent,at} = entry
    const time = Date.parse(at)
    authors.set(id, alias)
    if (!first.has(alias)) first.set(alias, time)
    if (time < start) continue
    current.push(entry)
    aliases.add(alias)
    if (parent && authors.get(parent) !== alias) interactions++
    if (time - first.get(alias) >= day) returning.add(alias)
  }
  return {...contributions(current), aliases:aliases.size, interactions, returns:returning.size}
}

async function report(stream, now = Date.now()) {
  const asOf = new Date(now).toISOString()
  const start = Date.parse(asOf.slice(0,10)) - 6 * day
  const chunks = []
  let bytes = 0
  for await (const chunk of stream) {
    const data = typeof chunk === 'string' ? Buffer.from(chunk) : chunk
    bytes += data.byteLength
    if (bytes > 2 * MiB) throw Error()
    chunks.push(data)
  }
  const raw = new TextDecoder('utf-8', {fatal:true}).decode(Buffer.concat(chunks))
  const payload = JSON.parse(raw)
  if (!payload?.thread || !Array.isArray(payload.replies)) throw Error()
  const rawReplies = payload.replies.length
  const counts = [payload.thread, payload].filter(part => Object.hasOwn(part,'reply_count'))
  if (!counts.length || counts.some(part => part.reply_count !== rawReplies) || rawReplies > 500) throw Error()
  if (payload.replies.some(row => !Number.isSafeInteger(row?.id) || row.id <= 0 ||
      typeof row.body !== 'string' || row.created_at == null)) throw Error()
  const {entries,skipped} = GuestFeed.read(payload)
  if (entries.some(entry => entry.at > asOf)) throw Error()
  return {
    asOf, fromUTC:new Date(start).toISOString(), rawReplies, bytes, skipped,
    pausePromotion:rawReplies >= 400 || bytes >= 1.5 * MiB,
    total:{...contributions(entries), ...GuestFeed.stats(entries)},
    last7Days:recent(entries,start),
    note:'Clients count accepted contributions by self-declared client. Aliases are unverified. Interactions count replies to other aliases. Returns count distinct aliases posting at least 24 hours after their first contribution. The last seven UTC dates include today and use the full history for parents and first visits.'
  }
}

if (require.main === module) {
  report(process.stdin).then(summary => console.log(JSON.stringify(summary))).catch(() => {
    console.error('Supply a complete UTF-8 CAMPFIRE thread 1793 with matching reply_count via stdin, at most 500 replies and 2 MiB.')
    process.exitCode = 1
  })
}

module.exports = { report }
