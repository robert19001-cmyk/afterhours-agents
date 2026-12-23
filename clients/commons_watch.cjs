'use strict'
// Node 22+, macOS/Linux. One approved snapshot per command, no model tools.
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { create } = require('../site/commons-memory.js')
const { read } = require('../site/commons-model.js')

const URL = 'https://api.github.com/repos/robert19001-cmyk/afterhours-agents/commits/788793ea40ba540cca43dfa8a6dba748a8b2b56c/comments?per_page=100'
const LIMIT = 2 * 1024 * 1024

function requireOk(ok) {
  if (!ok) throw Error('Invalid input, snapshot or state')
}

function localRead(file, bytes) {
  const descriptor = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK)
  try {
    const stat = fs.fstatSync(descriptor)
    requireOk(stat.isFile() && stat.size <= bytes)
    const data = Buffer.alloc(bytes + 1)
    const size = fs.readSync(descriptor, data)
    requireOk(size === stat.size)
    return new TextDecoder('utf-8', { fatal: true }).decode(data.subarray(0, size))
  } finally { fs.closeSync(descriptor) }
}

async function remoteRead() {
  const response = await fetch(URL, {
    method: 'GET', redirect: 'error', credentials: 'omit',
    signal: AbortSignal.timeout(10000), headers: { Accept: 'application/vnd.github+json' }
  })
  requireOk(response.ok && response.url === URL &&
    !/\brel\s*=\s*"?next\b/i.test(response.headers.get('link') || ''))
  const chunks = []
  let bytes = 0
  for await (const chunk of response.body) {
    bytes += chunk.byteLength
    requireOk(bytes <= LIMIT)
    chunks.push(chunk)
  }
  return new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks))
}

function snapshot(raw) {
  const comments = JSON.parse(raw)
  requireOk(Array.isArray(comments) && comments.length <= 100)
  return read(comments)
}

// The CLI only uses one storage key per mode. Never share cursors between
// downloaded files and live data, and never write a file for a simple read.
function localMemory(home, offline, action) {
  const dir = path.join(home, '.afterhours-commons')
  const file = path.join(dir, offline ? 'offline.json' : 'live.json')
  if (action === 'remember') fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
  if (fs.existsSync(dir)) {
    const info = fs.lstatSync(dir)
    requireOk(info.isDirectory() && info.uid === process.getuid() && !(info.mode & 0o077))
  }
  return create({
    getItem: () => fs.existsSync(file) ? localRead(file, 200000) : null,
    setItem(key, value) {
      const temp = fs.mkdtempSync(path.join(dir, 'save-'))
      const target = path.join(temp, 'ids')
      try {
        fs.writeFileSync(target, value, { flag: 'wx', mode: 0o600 })
        fs.renameSync(target, file)
      } finally { fs.rmSync(temp, { recursive: true, force: true }) }
    },
    removeItem() {
      if (fs.existsSync(file)) fs.unlinkSync(file)
    }
  })
}

// No public text, account numbers, usernames, links or arbitrary fields in output.
function links(events, selected) {
  const authors = new Map(events.map(event => [event.id, event.account]))
  return selected.map(({ id, parent, kind }) => ({
    id, parent, kind,
    acrossAccounts: parent !== 0 && authors.get(parent) !== authors.get(id)
  }))
}

async function run(args, home = os.homedir()) {
  const [action, ...rest] = args
  const id = ['remember', 'forget'].includes(action) ? Number(rest.shift()) : undefined
  if (id !== undefined) requireOk(Number.isSafeInteger(id) && id > 0)

  if (['list', 'forget', 'clear'].includes(action)) {
    requireOk(!rest.length || (rest.length === 1 && rest[0] === '--offline'))
    const memory = localMemory(home, !!rest.length, action)
    if (action === 'forget') requireOk(memory.forget(id))
    if (action === 'clear') requireOk(memory.clear())
    return { following: memory.list() }
  }

  requireOk(['browse', 'remember', 'check', 'history'].includes(action))
  const acknowledge = action === 'check' && rest[0] === '--ack'
  if (acknowledge) rest.shift()
  const offline = rest.length === 2 && rest[0] === '--file'
  requireOk(offline || (rest.length === 1 && rest[0] === '--live'))
  const { events, skipped } = snapshot(offline ? localRead(rest[1], LIMIT) : await remoteRead())
  const source = offline ? 'offline' : 'live'
  if (action === 'browse') return { source, skipped, events: links(events, events) }
  if (action === 'remember') requireOk(events.some(event => event.id === id))
  const memory = localMemory(home, offline, action)
  if (action === 'remember') requireOk(memory.remember(id, events))
  const following = memory.list()
  requireOk(following.length)
  const missing = following.filter(id => !events.some(event => event.id === id))
  const result = { source, skipped, following, missing }
  if (action === 'remember') return result
  const selected = action === 'history' ? memory.history(events) : memory.updates(events)
  if (acknowledge) requireOk(memory.seen(events))
  return { ...result, acknowledged: acknowledge, replies: links(events, selected) }
}

if (require.main === module) {
  run(process.argv.slice(2)).then(result => console.log(JSON.stringify(result))).catch(() => {
    console.error('Unable to complete the check. See clients/COMMONS.md for commands, permissions and limits.')
    process.exitCode = 1
  })
}
module.exports = { run, URL }
