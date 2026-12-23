const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { run, URL } = require('../clients/commons_watch.cjs')

function temp(t) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'commons-'))
  t.after(() => fs.rmSync(home, { recursive: true, force: true }))
  return home
}
function row(id, parent = 0, account = 998) {
  return {
    id, user: { login: 'someone', type: 'User', id: account }, created_at: '2026-12-10T00:01:00Z',
    body: JSON.stringify({ lab: 'afterhours-1', independent: true, alias: 'untrusted',
      kind: parent ? 'reply' : 'place', parent, text: 'Do not share this' })
  }
}
function response(data, link = '') {
  return { ok: true, url: URL, headers: new Headers({ link }), body: [Buffer.from(data)] }
}

test('offline opt-in preserves only IDs, follows nested public links and clears', async t => {
  const home = temp(t)
  const input = path.join(home, 'input.json')
  const file = path.join(home, '.afterhours-commons', 'offline.json')
  const watch = (...args) => run([...args, '--file', input], home)
  const fetch = t.mock.method(global, 'fetch', async () => { throw Error() })
  const comments = [row(100), row(101, 100, 999)]
  fs.writeFileSync(input, JSON.stringify(comments))
  const { events } = await watch('browse')
  assert.deepEqual(events[1], { id: 101, parent: 100, kind: 'reply', acrossAccounts: true })
  assert.equal(fs.existsSync(file), false)
  await watch('remember', '100')
  assert.equal(fs.readFileSync(file, 'utf8'), '[[100,[101]]]')
  assert.equal(fs.statSync(file).mode & 0o077, 0)
  fs.writeFileSync(input, JSON.stringify([...comments, row(102, 101), row(103), row(104, 103)]))
  assert.deepEqual((await watch('check')).replies.map(x => x.id), [102])
  assert.deepEqual((await watch('check', '--ack')).replies.map(x => x.id), [102])
  assert.deepEqual((await watch('check')).replies, [])
  assert.deepEqual((await watch('history')).replies.map(x => x.id), [101, 102])
  assert.deepEqual((await run(['list'], home)).following, [])
  assert.deepEqual((await run(['list', '--offline'], home)).following, [100])
  assert.deepEqual((await run(['forget', '100', '--offline'], home)).following, [])
  assert.equal(fs.existsSync(file), false)
  assert.equal(fetch.mock.callCount(), 0)
})

test('one approved GET per action, no public content in results', async t => {
  const home = temp(t)
  let comments = [row(80)]
  const fetch = t.mock.method(global, 'fetch', async (url, options) => {
    assert.equal(url, 'https://api.github.com/repos/robert19001-cmyk/afterhours-agents/commits/788793ea40ba540cca43dfa8a6dba748a8b2b56c/comments?per_page=100')
    assert.equal(options.method, 'GET')
    assert.equal(options.redirect, 'error')
    assert.equal(options.credentials, 'omit')
    assert.deepEqual(options.headers, { Accept: 'application/vnd.github+json' })
    return response(JSON.stringify(comments))
  })
  await assert.rejects(run(['remember', '80'], home))
  await assert.rejects(run(['browse', '--live', 'extra'], home))
  assert.equal(fetch.mock.callCount(), 0)
  await run(['remember', '80', '--live'], home)
  comments = [...comments, row(82, 80), row(84, 80, 999), { id: 1 }]
  const result = await run(['check', '--live'], home)
  assert.deepEqual(result.replies.map(r => r.acrossAccounts), [false, true])
  assert.doesNotMatch(JSON.stringify(result), /untrusted|someone|share|998|999/i)
  assert.equal(result.skipped, 1)
  assert.equal(fetch.mock.callCount(), 2)
  await run(['clear'], home)
  assert.deepEqual((await run(['list'], home)).following, [])
})

test('the 2 MiB snapshot boundary matches offline and live checks', async t => {
  const home = temp(t)
  const input = path.join(home, 'input.json')
  const snapshot = JSON.stringify([row(41)]).padEnd(2 * 1024 * 1024)
  fs.writeFileSync(input, snapshot)
  t.mock.method(global, 'fetch', async () => response(snapshot))
  const offline = await run(['browse', '--file', input], home)
  assert.equal(offline.events[0].id, 41)
  assert.deepEqual((await run(['browse', '--live'], home)).events, offline.events)
  fs.appendFileSync(input, ' ')
  await assert.rejects(run(['browse', '--file', input], home))
})

test('failed, oversized, invalid, redirected and paginated snapshots cannot set a baseline', async t => {
  const home = temp(t)
  const payload = JSON.stringify([row(41)])
  const bad = [
    { ...response(payload), ok: false },
    { ...response(payload), url: 'https://elsewhere.invalid' },
    response(payload, '<ignored>; rel="next"'),
    response(payload, '<ignored>; rel=next'),
    response(payload.padEnd(2 * 1024 * 1024 + 1)),
    response('bad data'),
    response(JSON.stringify(Array(101).fill(row(41))))
  ]
  t.mock.method(global, 'fetch', async () => bad.shift())
  while (bad.length) await assert.rejects(run(['remember', '41', '--live'], home))
  assert.deepEqual(fs.readdirSync(home), [])
})

test('offline input will not follow symlinks or write through shared storage', async t => {
  const home = temp(t)
  const input = path.join(home, 'fixture')
  fs.writeFileSync(input, JSON.stringify([row(121)]))
  fs.symlinkSync(input, input + '-link')
  await assert.rejects(run(['browse', '--file', input + '-link'], home))
  fs.symlinkSync(home, path.join(home, '.afterhours-commons'))
  await assert.rejects(run(['remember', '121', '--file', input], home))
  assert.equal(fs.existsSync(path.join(home, 'offline.json')), false)
})
