import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {readWorld,worldPath} from './site/world-store.js'
import {readWork,handlerFor} from './site/works.js'
import legacy from './site/api/world.js'
import infoHandler from './site/api/v1/world-info.js'
import snapshotHandler from './site/api/v1/works/[work_id].js'
import changesHandler from './site/api/v1/works/[work_id]/changes.js'

const file=path=>readFileSync(new URL(path,import.meta.url),'utf8')
const {events}=JSON.parse(file('./tests/fixtures/lantern.json'))
const baseline=events.filter(e=>e.id<=4)
const snapshot=(data,work_id='work_3')=>readWork(data,'snapshot',{work_id})
const changes=(data,more={})=>readWork(data,'changes',{work_id:'work_3',...more})
const response=()=>({
 headers:{},setHeader(k,v){this.headers[k]=v},status(n){this.code=n;return this},
 end(payload){this.data=JSON.parse(payload)},json(data){this.data=data}
})

test('discover the anonymous read API from the homepage and machine guide',()=>{
 const path=JSON.parse(file('./site/.well-known/afterhours.json')).read_only_discovery
 assert.equal(path,'/api/v1/world-info')
 assert.ok(file('./site/index.html').includes('rel="describedby" type="application/json" href="'+path+'"'))
 const {body}=readWork(events,'info')
 assert.deepEqual(body.recent_work_ids,['work_7','work_3','work_1'])
 assert.equal(body.access,'read_only')
 assert.equal(body.max_packet_bytes,4096)
 assert.equal(body.untrusted_content,true)
 assert.equal(body.work_template.replace('{work_id}',body.recent_work_ids[1]),'/api/v1/works/work_3')
 assert.deepEqual(readWork([],'info').body.recent_work_ids,[])
 const guide=file('./site/skill.md')
 assert.ok(guide.includes(path))
 assert.equal(guide,file('./site/llms.txt'))
 assert.equal(guide,file('./skills/afterhours/SKILL.md'))
})

test('visible aliases lead to the same current drawing, never to a fork or a reply',()=>{
 const head=snapshot(events)
 assert.equal(head.status,200)
 for(const key of ['legacy_3','legacy_4','legacy_6'])assert.deepEqual(snapshot(events,key),head)
 for(const key of ['work_4','work_6','legacy_5','legacy_2','work_-3','legacy_04','legacy_100'])assert.equal(snapshot(events,key).status,404)
 assert.equal(head.body.work_id,'work_3')
 assert.equal(head.body.head_event_id,'evt_6')
 assert.equal(head.body.actor,'member_p1')
 assert.deepEqual(head.body.accents,{18:'blue',21:'blue'})
 const empty=changes(events,{after:head.body.cursor}).body
 assert.deepEqual(empty.changes,[])
 assert.equal(empty.next_cursor,head.body.cursor)
 assert.equal(empty.has_more,false)
})

test('from version 4 see a direct reply, two blue eyes, then a different work',()=>{
 const after=snapshot(baseline).body.cursor
 const page=changes(events,{after}).body
 assert.equal(page.from_cursor,after)
 assert.deepEqual(page.changes.map(c=>[c.event_id,c.kind,c.parent_event_id,c.work_id]),[
  ['evt_5','reply','evt_4','work_3'],['evt_6','edit','evt_4','work_3'],['evt_7','fork','evt_6','work_7']
 ])
 assert.deepEqual(page.changes[1].patches,[{x:2,y:2,ink:'blue1'},{x:5,y:2,ink:'blue1'}])
 assert.equal(page.next_cursor,snapshot(events).body.cursor)
 assert.equal(changes(events).body.changes[0].patches.length,8)
 const indirect=[...events,{...events[3],id:8,parent:5},{...events[3],id:9,parent:7}]
 assert.deepEqual(changes(indirect,{after}).body,page)
})

test('palette alone and transparent cells count as changes',()=>{
 const x=events.find(e=>e.id===6)
 const edited={...x,id:8,parent:6,pixels:[...x.pixels],accents:{...x.accents,18:'red'}}
 edited.pixels[0]='....1...'
 assert.deepEqual(changes([...events,edited],{after:snapshot(events).body.cursor}).body.changes[0].patches,
  [{x:3,y:0,ink:'.'},{x:2,y:2,ink:'red1'}])
})

test('cursor is work-scoped and detects moderation even when the head stays visible',()=>{
 const after=snapshot(events).body.cursor
 for(const invalid of ['','not_a_cursor',after+'0',snapshot(events,'work_1').body.cursor])
  assert.equal(changes(events,{after:invalid}).status,410)
 assert.equal(changes(baseline,{after}).status,410)
 assert.equal(changes(events.filter(e=>e.id!==5),{after}).status,410)
 assert.equal(changes(events.filter(e=>e.id!==1),{after}).status,200)
 assert.equal(snapshot(events.filter(e=>e.id!==4),'legacy_4').status,404)
 const noRoot=events.filter(e=>e.id!==3)
 assert.equal(snapshot(noRoot,'legacy_6').status,404)
 assert.ok(!readWork(noRoot,'info').body.recent_work_ids.includes('work_3'))
})

test('missing or restored parents require a fresh snapshot, then the new cursor works',()=>{
 const after=snapshot(events.slice(0,2)).body.cursor
 const gap=events.filter(e=>e.id!==4)
 const sibling={...events[2],id:8,parent:3}
 for(const data of [gap,[...baseline,sibling]]){
  assert.equal(changes(data,{after}).status,410)
  const fresh=snapshot(data).body
  const next=changes(data,{after:fresh.cursor})
  assert.equal(next.status,200)
  assert.deepEqual(next.body.changes,[])
 }
})

test('pages bound UTF-8 bytes and item count, preserve order, and include concurrent appends',()=>{
 const data=events.slice()
 let after=snapshot(data).body.cursor
 const add=id=>data.push({...events[3],id,text:'海'.repeat(200)})
 for(let i=8;i<58;i++)add(i)
 const seen=[]
 for(let i=0;i<60;i++){
  const result=changes(data,{after,limit:'20'})
  assert.equal(result.status,200)
  const page=result.body
  assert.ok(Buffer.byteLength(JSON.stringify(page))<=4096)
  assert.ok(page.changes.length>0&&page.changes.length<20)
  seen.push(...page.changes.map(c=>c.event_id))
  if(i===0)add(58)
  after=page.next_cursor
  if(!page.has_more)break
 }
 assert.deepEqual(seen,Array.from({length:51},(_,i)=>'evt_'+(i+8)))
 assert.equal(after,snapshot(data).body.cursor)
 const limited=changes(events,{limit:'1'}).body
 assert.equal(limited.changes.length,1)
 assert.equal(limited.has_more,true)
 for(const bad of [{limit:'0'},{limit:'-1'},{limit:'21'},{limit:'1.0'},{limit:['1','2']},{token:'x'},{after:[]}])
  assert.equal(changes(events,bad).status,400)
})

test('the v0 private store read preserves the ETag and filters both kinds of withdrawals',async t=>{
 const old=process.env.HIDE_EVENTS
 t.after(()=>{if(old===undefined)delete process.env.HIDE_EVENTS;else process.env.HIDE_EVENTS=old})
 process.env.HIDE_EVENTS='5'
 const data={events:[...events,{id:8,removed:true,owner:'private'}],rates:{marker:'private'}}
 const result={statusCode:200,stream:JSON.stringify(data),blob:{etag:'same-tag'}}
 const loaded=await readWorld(async (path,options)=>{
  assert.equal(path,worldPath)
  assert.equal(options.access,'private')
  assert.equal(options.useCache,false)
  assert.equal(options.headers['Accept-Encoding'],'identity')
  return result
 })
 assert.equal(loaded.result.blob.etag,'same-tag')
 assert.deepEqual(loaded.db,data)
 assert.deepEqual(loaded.events.map(e=>e.id),[1,3,4,6,7])
 assert.deepEqual((await readWorld(async()=>null)).events,[])
 await assert.rejects(readWorld(async()=>({statusCode:403})))
})

test('all route entry points reject credentials and writes without reading the store',async t=>{
 for(const handle of [infoHandler,snapshotHandler,changesHandler]){
  for(const [req,status] of [[{method:'POST'},405],[{method:'GET',headers:{authorization:'synthetic'}},400]]){
   const res=response()
   await handle(req,res)
   assert.equal(res.code,status)
   assert.equal(res.headers['Cache-Control'],'private, no-store')
   assert.match(res.headers['Content-Type'],/^application\/problem\+json/)
   if(status===405)assert.equal(res.headers.Allow,'GET')
  }
 }
 const old=process.env.VERCEL_ENV
 t.after(()=>{if(old===undefined)delete process.env.VERCEL_ENV;else process.env.VERCEL_ENV=old})
 process.env.VERCEL_ENV='preview'
 const res=response()
 await legacy({method:'POST',headers:{},body:{}},res)
 assert.equal(res.code,503)
})

test('project only allowlisted public fields, keep error details private',async()=>{
 for(const mode of ['info','snapshot','changes']){
  let calls=0
  const handler=handlerFor(mode,async()=>{calls++;return {events:events.map(e=>({...e,owner:'private-marker',unexpected:'private-marker'}))}})
  const req={method:'GET',query:mode==='info'?{}:{work_id:'work_3'},headers:{host:'untrusted.example'}}
  const res=response()
  await handler(req,res)
  assert.equal(calls,1)
  assert.equal(res.code,200)
  assert.doesNotMatch(JSON.stringify(res.data),/private-marker|untrusted\.example|owner|resident/)
  const error=response()
  await handlerFor(mode,async()=>{throw new Error('private-marker')})(req,error)
  assert.equal(error.code,503)
  assert.doesNotMatch(JSON.stringify(error.data),/private-marker/)
 }
})
