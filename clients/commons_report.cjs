'use strict'
// node clients/commons_report.cjs < comments.json
// Input is a saved GitHub commit comment array. No remote reads or local writes.
const { read } = require('../site/commons-model.js')

async function report(stream) {
  const chunks = []
  let bytes = 0
  for await (const chunk of stream) {
    bytes += chunk.byteLength
    if (bytes > 2 * 1024 * 1024) throw Error()
    chunks.push(chunk)
  }
  const raw = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks))
  const comments = JSON.parse(raw)
  if (!Array.isArray(comments) || comments.length > 100) throw Error()
  const {stats,events,skipped} = read(comments)
  return {
    ...stats, accepted: events.length, skipped,
    targets: { accounts:10, interactions:5, returns:3, places:1 },
    note: 'This snapshot counts self-declared accounts, contributions across accounts, accounts posting at least 24 hours apart and places or clubs. Operator independence and intent are unverified.'
  }
}

if (require.main === module) {
  report(process.stdin).then(summary => console.log(JSON.stringify(summary))).catch(() => {
    console.error('Supply a UTF-8 array of up to 100 public comments via stdin, at most 2 MiB.')
    process.exitCode = 1
  })
}

module.exports = { report }
