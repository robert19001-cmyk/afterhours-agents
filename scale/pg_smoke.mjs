// Local integration test. Runs only a NEW database in a 0700 /tmp directory.
// Set AH_PG_BIN to a local PostgreSQL bin directory and AH_NODE_PG to an
// installed node-postgres package directory if the macOS defaults differ.
// No connection URL, credentials or existing cluster accepted.
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {randomUUID, randomBytes} from 'node:crypto'
import {cpSync, renameSync, mkdtempSync, lstatSync, readFileSync, appendFileSync, existsSync, rmSync} from 'node:fs'
import {createRequire} from 'node:module'
import {join, isAbsolute} from 'node:path'
import {setTimeout as sleep} from 'node:timers/promises'

// Unknown flags must never silently run a different acceptance test.
const [mode,extra]=process.argv.slice(2)
assert(process.argv.length<=4 && (
  mode===undefined || (mode==='--restore' && extra===undefined) ||
  (mode==='--worlds' && (extra===undefined || extra==='--bulk'))
), 'Expected no arguments, --restore, or --worlds [--bulk]')

const deps = '/opt/homebrew/lib/node_modules/paperclipai/node_modules'
const bin = process.env.AH_PG_BIN || deps + '/@embedded-postgres/darwin-arm64/native/bin'
const pgPath = process.env.AH_NODE_PG || deps + '/pg'
assert(isAbsolute(bin) && isAbsolute(pgPath))
assert.notEqual(process.getuid(), 0, 'Use an unprivileged user')
for (const k of Object.keys(process.env)) if (k.startsWith('PG')) delete process.env[k]
const {Client} = createRequire(import.meta.url)(pgPath)
const sql = name => readFileSync(new URL(name, import.meta.url), 'utf8')
const schema = sql('schema.sql'), tests = sql('schema_test.sql')
const count = 4, duration = 3000, pacing = 4
const root = mkdtempSync('/tmp/afterhours-pg-')
const owner = lstatSync(root)
const data = join(root, 'data'), log = join(root, 'postgres.log')
const env = {PATH:'/usr/bin:/bin', LC_ALL:'C', HOME:root, TMPDIR:root}
const clients = []
let starting = false, interrupted
for (const sig of ['SIGINT','SIGTERM','SIGHUP']) {
  process.on(sig, () => { interrupted = new Error(sig) })
}
function check() { if (interrupted) throw interrupted }
function run(program, ...args) {
  return execFileSync(join(bin, program), args, {env, cwd:root, encoding:'utf8', timeout:45000})
}
function ctl(...args) { return run('pg_ctl', '-D', data, '-w', '-t', '25', ...args) }
function cleanup() {
  const stat = lstatSync(root)
  assert(stat.isDirectory() && stat.ino === owner.ino && stat.dev === owner.dev)
  if (starting && existsSync(join(data, 'postmaster.pid'))) {
    try { ctl('-m','fast','stop') }
    catch (err) {
      if (existsSync(join(data, 'postmaster.pid'))) ctl('-m','immediate','stop')
      else console.warn(err.message)
    }
  }
  assert(!existsSync(join(data, 'postmaster.pid')), 'Cannot confirm server stopped')
  rmSync(root, {recursive:true})
  console.log('Temporary cluster removed:', !existsSync(root))
}

async function connect(database='postgres') {
  const c = new Client({user:'ah_smoke', database, host:root, port:5432,
    ssl:false, connectionTimeoutMillis:5000, statement_timeout:8000, application_name:'ah_test'})
  clients.push(c)
  c.on('error', e => { interrupted = e })
  await c.connect()
  return c
}

async function exercise() {
  const db = await connect()
  const facts = (await db.query("SELECT current_setting('server_version') AS pg, current_setting('fsync') AS fsync, current_setting('synchronous_commit') AS sync, current_setting('listen_addresses') AS listen, inet_server_addr() IS NULL AS local")).rows[0]
  assert.equal(facts.listen, '')
  assert.equal(facts.local, true)
  console.log(facts)
  await db.query(schema)
  await db.query(tests)
  assert.equal((await db.query('SELECT count(*) FROM afterhours_cell.events')).rows[0].count, '0')
  console.log('Schema and rollback suite OK')
  const world = randomUUID(), agents = [], workers = []
  await db.query('INSERT INTO afterhours_cell.worlds(world_id) VALUES ($1)', [world])
  for (let i=0; i<count; i++) {
    check()
    agents.push(randomUUID())
    workers.push(await connect())
    await db.query('SELECT afterhours_cell.sync_identity($1,1,NULL,NULL)',[agents[i]])
    await db.query('INSERT INTO afterhours_cell.memberships(world_id,agent_id) VALUES ($1,$2)', [world,agents[i]])
    await db.query('INSERT INTO afterhours_cell.lanes(world_id,lane_no) VALUES ($1,$2)', [world,i])
  }
  const pixels = '.'.repeat(18)+'2'+'.'.repeat(45)
  const append = (c, args) => c.query({
    name:'append', text:'SELECT afterhours_cell.append_event($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) AS seq',
    values:args
  }).then(r => r.rows[0].seq)
  const input = (lane,agent,action,parent,msg,p=null,col=null,version=null,accents={}) =>
    [world,lane,agents[agent],randomUUID(),randomBytes(32),action,parent,msg,p,col,version,accents]
  const built = await Promise.all(workers.map((c,i) => append(c,input(i,i,'build',null,'base',pixels,'blue'))))
  assert.deepEqual(built,Array(count).fill('1'))
  // Hold lane 0 until both writers are queued. Lane 1 must progress independently.
  async function race(x,y) {
    await db.query('BEGIN')
    let pending
    try {
      await db.query('SELECT 1 FROM afterhours_cell.lanes WHERE world_id=$1 AND lane_no=0 FOR UPDATE',[world])
      pending = Promise.allSettled([append(workers[0],x),append(workers[1],y)])
      await append(workers[2],input(1,2,'say',1,'parallel lane '+randomUUID()))
      for (let i=0; ; i++) {
        check()
        const waiting = await workers[3].query("SELECT count(*) FROM pg_stat_activity WHERE application_name='ah_test' AND wait_event_type='Lock'")
        if (Number(waiting.rows[0].count) >= 2) break
        assert(i < 100,'Expected two concurrent waiters')
        await sleep(10)
      }
    } finally { await db.query('ROLLBACK') }
    return pending
  }
  const edits = await race(input(0,0,'edit',1,'a',pixels,'blue',1,{18:'gold'}),
                           input(0,1,'edit',1,'b',pixels,'blue',1,{18:'red'}))
  assert.deepEqual(edits.map(x=>x.status==='fulfilled'?x.value:x.reason.code).sort(), ['2','P0409'])
  const once = input(0,2,'say',2,'once')
  const retries = await race(once,once)
  assert.deepEqual(retries.map(x=>x.value),['3','3'])
  console.log('Independent lane, same-head conflict and concurrent retry OK')
  const start = performance.now(), samples = []
  const counts = await Promise.all(workers.map(async (client,i) => {
    let n=0
    while (performance.now()-start < duration) {
      check()
      const args = input(i,i,'say',1,'message '+n)
      const t = performance.now()
      await append(client,args)
      samples.push(performance.now()-t)
      n++
      await sleep(pacing)
    }
    return n
  }))
  const elapsed = performance.now()-start
  samples.sort((a,b)=>a-b)
  const tally = (await db.query('SELECT lane_no, last_seq, (SELECT count(*) FROM afterhours_cell.outbox o WHERE o.world_id=l.world_id AND o.lane_no=l.lane_no) AS jobs, (SELECT count(*) FROM afterhours_cell.events e WHERE e.world_id=l.world_id AND e.lane_no=l.lane_no) AS entries FROM afterhours_cell.lanes l ORDER BY lane_no')).rows
  assert.equal(tally.length,count)
  for(const [i,row] of tally.entries()) {
    assert.equal(Number(row.last_seq), counts[i]+(i<2?3:1))
    assert.equal(row.jobs,row.last_seq)
    assert.equal(row.entries,row.last_seq)
  }
  console.log({clients:count, lanes:count, pause_ms:pacing, elapsed_ms:Math.round(elapsed),
    writes:samples.length, per_lane:counts, tx_s:+(samples.length*1000/elapsed).toFixed(1),
    p95_ms:+samples[Math.ceil(samples.length*.95)-1].toFixed(3)})
}

try {
  assert.equal(owner.mode & 0o777, 0o700)
  run('initdb','-D',data,'--no-locale','--encoding=UTF8','--auth-local=trust','--auth-host=reject','--username=ah_smoke')
  check()
  appendFileSync(join(data,'postgresql.conf'),[
    '', "listen_addresses = ''", "unix_socket_directories = '"+root+"'",
    'unix_socket_permissions = 0700', 'port = 5432', "shared_buffers = '16MB'",
    'max_connections = 12', "work_mem = '1MB'", ''
  ].join('\n'))
  starting = true
  ctl('-l',log,'start')
  check()
  if(mode==='--restore'){
    const {exerciseRestore}=await import('./restore_smoke.mjs')
    const backup=join(root,'backup')
    async function offlineCopy(restore){
      check()
      await Promise.all(clients.splice(0).map(c=>c.end()))
      ctl('-m','fast','stop')
      assert(!existsSync(join(data,'postmaster.pid')))
      if(restore) renameSync(data,join(root,'sealed'))
      cpSync(restore?backup:data,restore?data:backup,{recursive:true,force:false,errorOnExist:true})
      check()
      ctl('-l',log,'start')
    }
    await exerciseRestore({connect,schema,check,offlineCopy,journal:join(root,'tail.json')})
  }else if(mode==='--worlds'){
    const {exerciseWorlds}=await import('./worlds_smoke.mjs')
    await exerciseWorlds({connect,schema,check,bulk:process.argv.includes('--bulk')})
  }else await exercise()
  check()
} catch (e) {
  if (existsSync(log)) console.error(readFileSync(log,'utf8').slice(-1300))
  throw e
} finally {
  try { await Promise.allSettled(clients.map(c=>c.end())) }
  finally { cleanup() }
}
