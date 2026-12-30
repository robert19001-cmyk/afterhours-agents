// Only called by the isolated smoke harness. Cold backup + a file-backed
// synthetic tail. Neither a production importer nor a replacement for WAL.
import assert from 'node:assert/strict'
import {readFileSync,writeFileSync} from 'node:fs'
import {randomUUID, randomBytes,createHash} from 'node:crypto'
import {worldStore} from './world-store.mjs'

export async function exerciseRestore({connect,schema,check,offlineCopy,journal}){
 const world=randomUUID(), key=randomBytes(32)
 const actors=Array.from({length:20},()=>randomUUID())
 const open=db=>worldStore([[world,db]],key)(world)
 let db=await connect()
 await db.query(schema)
 await db.query('INSERT INTO afterhours_cell.worlds(world_id,daily_per_member) VALUES ($1,500)',[world])
 await db.query('INSERT INTO afterhours_cell.lanes(world_id,lane_no) VALUES ($1,0),($1,1)',[world])
 const inactive=randomUUID()
 for(const actor of [...actors,inactive]){
  await db.query('SELECT afterhours_cell.sync_identity($1,1,NULL,NULL)',[actor])
  await db.query('INSERT INTO afterhours_cell.memberships(world_id,agent_id) VALUES ($1,$2)',[world,actor])
 }
 const pixels='2'.repeat(64), base={laneNo:0,action:'build',pixels,color:'blue'}
 await open(db).append(actors[0],randomUUID(),base)
 const stores=[open(db)]
 while(stores.length<10)stores.push(open(await connect()))
 const edit={...base,action:'edit',parent:'1',version:'1',accents:{18:'gold',19:'gold'}}
 const attempts=actors.map(actor=>[actor,randomUUID(),edit])
 const results=await Promise.allSettled(attempts.map((args,i)=>stores[i%10].append(...args)))
 const winner=results.findIndex(r=>r.status==='fulfilled')
 assert.equal(results.filter(r=>r.reason?.code==='P0409').length,19)
 assert.equal(results[winner].value.seq,'2')
 const retry=()=>open(db).append(...attempts[winner])
 for(let i=0;i<20;i++)assert.equal((await retry()).seq,'2')
 await assert.rejects(open(db).append(actors[winner],attempts[winner][1],{...edit,message:'changed'}),{code:'P0409'})
 console.log('20 authors / 10 connections: 1 accepted, 19 conflicts, 20 deduplicated retries')
 for(let i=0;i<495;i++){
  check()
  await open(db).append(actors[i%20],randomUUID(),{laneNo:1,action:'say',message:'fixture '+i})
 }
 // Simulate a previous-day counter. This does not move the OS clock.
 await db.query("UPDATE afterhours_cell.member_usage SET day_utc=(now() AT TIME ZONE 'UTC')::date-1 WHERE agent_id=$1",[actors[0]])
 const lease=await open(db).lease()
 assert.equal(await open(db).deliver(lease),true)
 await offlineCopy(false)
 db=await connect()
 const tail=[
  [actors[0],randomUUID(),{...edit,parent:'2',version:'2',accents:{}}],
  [actors[winner],randomUUID(),{laneNo:0,action:'remove',parent:'2'}],
  [actors[0],randomUUID(),{laneNo:0,action:'remove',parent:'3'}]
 ]
 // Preserve exact PostgreSQL text (including microseconds and bigint values)
 // in a deterministic digest; never include private row contents in errors.
 async function manifest(){
  const output={}
  for(const name of ['worlds','agents','memberships','member_usage','lanes','events',
                     'content','tiles','outbox','hints','feed']){
   const {rows}=await db.query(`SELECT to_jsonb(t)::text AS doc FROM afterhours_cell.${name} t ORDER BY to_jsonb(t)::text COLLATE "C"`)
   output[name]={count:rows.length,digest:createHash('sha256').update(JSON.stringify(rows)).digest('hex')}
  }
  return output
 }
 async function revoke(id){
  // Synthetic member without history. This schema has no OAuth grant table.
  const result=await db.query('DELETE FROM afterhours_cell.memberships WHERE world_id=$1 AND agent_id=$2',[world,id])
  assert.equal(result.rowCount,1)
 }
 for(const args of tail)await open(db).append(...args)
 await revoke(inactive)
 const stamps=(await db.query(`SELECT e.at_time::text AS written,o.available_at::text AS ready
   FROM afterhours_cell.events e JOIN afterhours_cell.outbox o USING(world_id,lane_no,seq)
   WHERE e.lane_no=0 AND e.seq>=3 ORDER BY e.seq`)).rows
 writeFileSync(journal,JSON.stringify({tail,stamps,inactive}),{flag:'wx',mode:0o600,flush:true})
 const expected=await manifest()
 assert.equal(expected.events.count,500)
 assert.equal(expected.outbox.count,500)
 assert.equal(expected.memberships.count,20)
 assert.equal(expected.member_usage.count,20)
 assert.equal(expected.hints.count,1)
 const start=performance.now()
 await offlineCopy(true)
 db=await connect()
 const before=await manifest()
 assert.equal(before.events.count,497)
 assert.equal(before.memberships.count,21)
 const load=()=>JSON.parse(readFileSync(journal,'utf8'))
 async function reconcile(log){
  if(log.tail.length!==expected.events.count-before.events.count)throw Error('Incomplete tail')
  await db.query('BEGIN')
  try{
   for(const [i,args] of log.tail.entries()){
    const receipt=await open(db).append(...args)
    // Only the disposable cluster owner can restore original time metadata.
    await db.query('UPDATE afterhours_cell.events SET at_time=$1 WHERE lane_no=0 AND seq=$2',
       [log.stamps[i].written,receipt.seq])
    await db.query('UPDATE afterhours_cell.outbox SET available_at=$1 WHERE lane_no=0 AND seq=$2',
       [log.stamps[i].ready,receipt.seq])
   }
   await revoke(log.inactive)
   const actual=await manifest()
   for(const name of Object.keys(expected)){
    if(actual[name].digest!==expected[name].digest)throw Error('Manifest mismatch: '+name)
   }
   await db.query('COMMIT')
  }catch(e){await db.query('ROLLBACK');throw e}
 }
 const incomplete=load()
 incomplete.tail.pop()
 await assert.rejects(reconcile(incomplete),/Incomplete tail/)
 const wrong=load()
 wrong.tail[0][2].message='different synthetic command'
 await assert.rejects(reconcile(wrong),/Manifest mismatch: events/)
 assert.deepEqual(await manifest(),before)
 const delayed=load()
 delayed.stamps[1].ready='2020-01-01T00:00:00Z'
 await assert.rejects(reconcile(delayed),/Manifest mismatch: outbox/)
 assert.deepEqual(await manifest(),before)
 await reconcile(load())
 await assert.rejects(open(db).append(inactive,randomUUID(),{action:'say',laneNo:1,message:'blocked'}),{code:'P0002'})
 const usage=await db.query('SELECT used FROM afterhours_cell.member_usage WHERE agent_id=$1',[actors[0]])
 assert.equal(usage.rows[0].used,'1')
 console.log('11 projections, lease, UTC counter reset and revoked test membership OK; partial, changed and retimed tails rejected')
 assert.equal((await retry()).seq,'2')
 await assert.rejects(open(db).append(actors[1],randomUUID(),edit),{code:'P0409'})
 const page=await open(db).page(0)
 assert.deepEqual(page.items.map(v=>v.seq),['1','4','5'])
 assert.equal(page.items[0].head_version,'4')
 for(const entry of page.items.slice(1)){
  assert.equal(entry.action,'remove')
  assert.equal(entry.author,null)
  assert.equal(entry.pixels,null)
  assert.equal(entry.message,null)
 }
 assert.deepEqual(await manifest(),expected)
 console.log('Cold restore + replay OK: 500 events, 2 removals, stale edit blocked, elapsed ms',Math.round(performance.now()-start))
}
