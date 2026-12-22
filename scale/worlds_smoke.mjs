import assert from 'node:assert/strict'
import {randomUUID,randomBytes} from 'node:crypto'
import {worldStore} from './world-store.mjs'

export async function exerciseWorlds({connect,schema,check,bulk}){
 const admin=await connect(), agent=randomUUID(),key=randomBytes(32)
 const A=randomUUID(),B=randomUUID(),C=randomUUID()
 const clients=[]
 for(const db of ['east','west']){
  check()
  await admin.query('CREATE DATABASE '+db)
  const pair=[await connect(db),await connect(db)]
  await pair[0].query(schema)
  clients.push(pair)
 }
 const [[east,east2],[west,west2]]=clients
 for(const [db,id] of [[east,A],[west,B],[west,C]]){
  await db.query('INSERT INTO afterhours_cell.worlds(world_id,daily_per_member) VALUES ($1,2)',[id])
  await db.query('INSERT INTO afterhours_cell.lanes(world_id,lane_no) VALUES ($1,0),($1,1)',[id])
  await db.query('SELECT afterhours_cell.sync_identity($1,1,NULL,NULL)',[agent])
  await db.query('INSERT INTO afterhours_cell.memberships(world_id,agent_id) VALUES ($1,$2)',[id,agent])
 }
 const open=worldStore([[A,east],[B,west],[C,west]],key)
 const alt=worldStore([[A,east2],[B,west2]],key)
 const a=open(A),b=open(B),c=open(C)
 const post=(s,msg,req=randomUUID(),laneNo=0)=>s.append(agent,req,{laneNo,action:'say',message:msg})
 const req=randomUUID()
 assert.throws(()=>open(randomUUID()),/Unknown/)
 await assert.rejects(a.page(0,'1e2'),RangeError)
 await assert.rejects(b.page(0,'0',101),RangeError)
 for(let i=0;i<10;i++){
  const results=await Promise.all([post(a,'east',req),post(alt(A),'east',req),
    post(b,'west',req),post(alt(B),'west',req)])
  for(const [index,result] of results.entries())
   assert.deepEqual(result,{world:index<2?A:B,laneNo:0,seq:'1'})
 }
 await assert.rejects(post(a,'changed',req),{code:'P0409'})
 assert.equal((await a.page(0)).items[0].message,'east')
 assert.equal((await b.page(0)).items[0].message,'west')
 assert.notEqual((await a.page(0)).items[0].author,(await b.page(0)).items[0].author)
 assert.deepEqual((await c.page(0)).items,[])
 for(const db of [east,west])assert.equal((await db.query('SELECT count(*) FROM afterhours_cell.outbox')).rows[0].count,'1')
 console.log('40 submissions over four concurrent connections, two databases, same retry UUID: one event per world')
 await assert.rejects(a.append(agent,randomUUID(),{action:'say',laneNo:0,parent:'999',message:'bad'}),{code:'P0404'})
 const race=await Promise.allSettled([post(a,'one'),post(alt(A),'two',randomUUID(),1)])
 assert.equal(race.filter(r=>r.status==='fulfilled').length,1)
 assert.equal(race.find(r=>r.status==='rejected').reason.code,'P0429')
 assert.equal((await post(a,'east',req)).seq,'1')
 await east.query('UPDATE afterhours_cell.worlds SET paused=true')
 await assert.rejects(post(a,'blocked'),{code:'P0503'})
 await east.query('BEGIN')
 try{
  await east.query('LOCK afterhours_cell.lanes IN ACCESS EXCLUSIVE MODE')
  assert.equal((await post(b,'another')).seq,'2')
  assert.equal((await post(c,'other')).seq,'1')
 }finally{await east.query('ROLLBACK')}
 const page=await b.page(0,'0',1)
 assert.equal(page.next,'1')
 assert.equal((await b.page(0,page.next)).items[0].message,'another')
 console.log('Concurrent quota, rollback, pause, lock isolation and bounded cursor OK')
 const job=await b.lease()
 assert.equal(job.seq,'1')
 await assert.rejects(c.deliver(job),/Wrong world/)
 assert.equal(await b.deliver(job),true)
 // Lose the ACK. A second worker advances the horizon before the old lease expires.
 const other=await alt(B).lease()
 assert.equal(other.seq,'2')
 assert.equal(await alt(B).deliver(other),true)
 assert.equal(await alt(B).ack(other),true)
 await west.query("UPDATE afterhours_cell.outbox SET available_at=now()-interval '1 second' WHERE world_id=$1",[B])
 const retry=await alt(B).lease()
 assert.equal(retry.attempts,2)
 assert.notEqual(retry.lease_id,job.lease_id)
 assert.equal(await b.ack(job),false)
 assert.equal(await alt(B).deliver(retry),false)
 assert.equal(await alt(B).ack(retry),true)
 assert.equal(await b.lease(),null)
 assert.equal((await west.query('SELECT through_seq FROM afterhours_cell.hints WHERE world_id=$1',[B])).rows[0].through_seq,'2')
 assert.equal((await c.lease()).world_id,C)
 await a.append(agent,randomUUID(),{action:'remove',parent:'1',laneNo:0})
 assert.ok(!(await a.page(0)).items.some(e=>e.message==='east'))
 assert.equal((await b.page(0)).items[0].message,'west')
 console.log('Lost ACK, late ACK, replay after newer delivery and isolated removal OK')
 // Lose a client connection after commit, then recover with the same request.
 const doomed=await connect('west')
 const disconnected=worldStore([[C,doomed]],key)(C)
 const recover=randomUUID()
 const receipt=await post(disconnected,'survives',recover)
 await doomed.end()
 await assert.rejects(disconnected.page(0))
 assert.deepEqual(await post(c,'survives',recover),receipt)
 assert.equal((await c.page(0)).items.length,2)
 console.log('Disconnected client replay OK')
 if(bulk){
  const start=performance.now()
  for(const [db,id] of [[west,B],[east,A]]){
   for(let i=0;i<20;i++){
    check()
    await db.query(`WITH agents AS (
      INSERT INTO afterhours_cell.agents(agent_id,revision)
      SELECT gen_random_uuid(),1 FROM generate_series(1,50000) RETURNING agent_id)
      INSERT INTO afterhours_cell.memberships(world_id,agent_id)
      SELECT $1,agent_id FROM agents`,[id])
   }
   await db.query('ANALYZE afterhours_cell.memberships')
   const n=(await db.query('SELECT count(*) FROM afterhours_cell.memberships WHERE world_id=$1',[id])).rows[0].count
   assert.equal(n,'1000001')
   const plan=await db.query('EXPLAIN SELECT public_id FROM afterhours_cell.memberships WHERE world_id=$1 AND agent_id=$2',[id,agent])
   assert.match(plan.rows[0]['QUERY PLAN'],/Index/)
   console.log(n,plan.rows[0]['QUERY PLAN'])
  }
  console.log('Two million synthetic memberships in seconds:',((performance.now()-start)/1000).toFixed(2))
  const work=[]
  for(const [db,id] of [[east,A],[west,B]]){
   await db.query('UPDATE afterhours_cell.worlds SET paused=false WHERE world_id=$1',[id])
   const {rows}=await db.query('SELECT agent_id FROM afterhours_cell.memberships WHERE world_id=$1 AND agent_id<>$2 ORDER BY agent_id LIMIT 1000',[id,agent])
   assert.equal(rows.length,1000)
   for(const n of [0,1])work.push({store:n?alt(id):open(id),n,rows:rows.slice(n*500,n*500+500)})
  }
  const times=[],begin=performance.now()
  await Promise.all(work.map(async ({store,n,rows})=>{
   for(const {agent_id} of rows){
    check()
    const t=performance.now()
    await store.append(agent_id,randomUUID(),{action:'say',laneNo:n,message:'synthetic'})
    times.push(performance.now()-t)
   }
  }))
  const elapsed=performance.now()-begin
  times.sort((a,b)=>a-b)
  assert.equal(times.length,2000)
  for(const [db,id] of [[east,A],[west,B]]){
   const {rows}=await db.query("SELECT count(DISTINCT author) AS writers FROM afterhours_cell.feed WHERE world_id=$1 AND message='synthetic'",[id])
   assert.equal(rows[0].writers,'1000')
  }
  console.log('2000 distinct writers, 4 connections, local writes/s',Math.round(times.length*1000/elapsed),
    'p95 ms',times[1899].toFixed(2),'p99 ms',times[1979].toFixed(2))
  const latency=[]
  const startRun=performance.now()
  await Promise.all(work.map(async ({store,n,rows})=>{
   for(const {agent_id} of rows){
    check()
    await new Promise(resolve=>setTimeout(resolve,5))
    const t=performance.now()
    const result=await store.append(agent_id,randomUUID(),{action:'say',laneNo:n,message:'second'})
    const read=await store.page(n,(BigInt(result.seq)-1n).toString(),1)
    assert.equal(read.items[0].seq,result.seq)
    assert.equal(read.items[0].message,'second')
    latency.push(performance.now()-t)
   }
  }))
  const duration=performance.now()-startRun
  latency.sort((a,b)=>a-b)
  console.log('2000 paced write/read pairs, elapsed ms',Math.round(duration),'pairs/s',Math.round(latency.length*1000/duration),
   'p95 ms',latency[1899].toFixed(2),'p99 ms',latency[1979].toFixed(2))
 }
}
