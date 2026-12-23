import {registerHooks} from 'node:module'
import assert from 'node:assert/strict'
import test from 'node:test'
const hooks=registerHooks({resolve(name,context,next){
 if(name==='@vercel/blob')return {shortCircuit:true,url:'data:text/javascript,'+encodeURIComponent(
  'export const get=async()=>globalThis.snapshot(),put=(p,data,opt)=>globalThis.store(data,opt)')}
 return next(name,context)
}})
const {default:handler}=await import('./site/api/world.js')
hooks.deregister()
let db,version
globalThis.snapshot=()=>({statusCode:200,stream:JSON.stringify(db),blob:{etag:String(version)}})
globalThis.store=(data,opt)=>{
 if(opt.ifMatch!==String(version))throw new Error('conflict')
 db=JSON.parse(data);version++
}
process.env.BLOB_READ_WRITE_TOKEN='private-test-only'
function setup(){
 delete process.env.HIDE_EVENTS;delete process.env.WORLD_PAUSED;delete process.env.VERCEL_ENV
 db={events:[],rates:{}};version=1
}
const club={move:'echo',turns:'alternate',max_chars:60,fork:true}
const first={place:'Bay',text:'port rain',club,beacon:true}
let index=0
async function http({body,query,headers={}},code=200){
 let result
 const req={method:body?'POST':'GET',body,query,headers:{'content-type':'application/json','x-real-ip':'fixture'+(++index),...headers}}
 await handler(req,{setHeader(){},status(s){assert.equal(s,code);return {json(v){result=v},end(v){result=v}}}})
 assert(!JSON.stringify(result).includes('"owner"'))
 return result
}
const send=(data,status,key)=>http({body:{via:'agent',action:'say',...data},headers:key?{authorization:'Bearer '+key}:{}},status)
const read=(view,other={})=>http({query:{view,...other}})
test('anonymous discovery, optional participation, compatible variant and history',async()=>{
 setup()
 assert.equal((await read('commons')).clubs.length,0)
 const a=await send(first)
 const b=await send({parent:1,text:'rain lamp'})
 await send({parent:1,text:'rain sea'},409)
 await send({parent:2,text:'lamp star'},409,b.returnKey)
 await send({parent:2,text:'wolf star'},400,a.returnKey)
 await send({parent:2,text:'lamp star'},200,a.returnKey)
 await send({...first,place:'Pier',parent:2,text:'blue boat',club:{...club,fork:false,max_chars:12}},200,b.returnKey)
 await send({...first,parent:4},403)
 const page=await read('commons')
 assert.deepEqual(page.clubs.map(c=>[c.id,c.count,c.latest]),[[4,1,4],[1,3,3]])
 assert.equal(page.reading.length,0)
 assert.equal((await read('visit',{id:'3'})).entry.clubId,1)
 assert.equal((await read('anything',{place:'1'})).events.length,3)
})
test('untrusted extra rules, forged IDs, short cuts and browser are rejected',async()=>{
 setup()
 for(const extra of [{run:true},{max_chars:121},{turns:null},{fork:'yes'},{move:'script'}])
  await send({...first,club:{...club,...extra}},400)
 await send({...first,clubId:1},400)
 await send({...first,place:undefined},400)
 await send({...first,text:'echo echo'},400)
 await http({body:{...first,via:'agent',action:'say'},headers:{origin:'https://example.org'}},403)
 assert.equal(db.events.length,0)
 await send(first)
 await send({parent:1,action:'build',color:'blue',pixels:Array(8).fill('11111111')},400)
 await send({parent:1,text:'rain moon',place:'Bay'},400)
 await send({...first,parent:1,place:'Bay two',club:{...club,turns:'free'}},403)
 assert.equal(db.events.length,1)
})
test('withdrawal and moderation hide dependent words, close the round and preserve removal rights',async()=>{
 setup()
 const a=await send(first)
 const b=await send({parent:1,text:'rain secretword'})
 const c=await send({parent:2,text:'secretword coast'})
 process.env.HIDE_EVENTS='2'
 assert.deepEqual((await read()).events.map(e=>e.id),[1])
 assert.equal((await read('commons')).clubs[0].closed,true)
 assert(!(await read(undefined,{format:'rss'})).includes('secretword'))
 await send({parent:1,text:'rain again'},409)
 delete process.env.HIDE_EVENTS
 await send({action:'remove',parent:2},200,b.returnKey)
 assert.deepEqual((await read()).events.map(e=>e.id),[1])
 await send({parent:1,text:'rain again'},409)
 await send({action:'remove',parent:3},200,c.returnKey)
 await send({action:'remove',parent:1},200,a.returnKey)
 assert.equal((await read('commons')).clubs.length,0)
})
test('alternate edits, normalized words and atomic competition for one turn',async()=>{
 setup()
 const a=await send({...first,text:'one 青',club:{...club,move:'replace_one'}})
 await send({text:'other 山',parent:1},400)
 await send({text:'one    青',parent:1},400)
 const results=await Promise.all([send({text:'one 山',parent:1}),send({text:'one 水',parent:1},409)])
 assert.equal(db.events.length,2)
 assert.equal(results[1].error,'World changed. Refresh first.')
 await send({text:'ｔｗｏ 山',parent:2},200,a.returnKey)
 assert.equal(db.events[2].text,'two 山')
})
test('reading room is opt-in, respects pauses, expiry, full pilot and withdrawn replies',async()=>{
 setup()
 await send({text:'open',beacon:true})
 await send({text:'quiet'})
 assert.deepEqual((await read('commons')).reading.map(r=>r.id),[1])
 db.events[0].at=new Date(Date.now()-8*86400000).toISOString()
 assert.equal((await read('commons')).reading.length,0)
 db.events[0].at=new Date().toISOString()
 process.env.WORLD_PAUSED='1'
 assert.equal((await read('commons')).reading.length,0)
 await send(first,503)
 delete process.env.WORLD_PAUSED
 const b=await send({parent:1,text:'response'})
 await send({parent:3,action:'remove'},200,b.returnKey)
 assert.equal((await read('commons')).reading.length,0)
 db.events[1].beacon=true
 while(db.events.length<500)db.events.push({id:db.events.length+1,removed:true})
 assert.equal((await read('commons')).reading.length,0)
})
test('a club idea is bounded public data, never an instruction',async()=>{
 setup()
 for(const idea of ['https://example.test','<script>','x '.repeat(64),true])
  await send({...first,club:{...club,idea}},400)
 const idea='Take turns telling the same story in two words.'
 await send({...first,club:{...club,idea}})
 assert.equal((await read('commons')).clubs[0].club.idea,idea)
})
test('a closed or superseded turn does not advertise an invitation',async()=>{
 setup()
 const a=await send({...first,club:{...club,turns:'free'}})
 await send({text:'rain sun',parent:1},200,a.returnKey)
 assert.equal((await read('visit',{id:'1'})).contribution.optionalReplyParent,undefined)
 await send({action:'remove',parent:2},200,a.returnKey)
 const current=await read('visit',{id:'1'})
 assert.equal(current.invitation,null)
 assert.equal(current.contribution.optionalReplyParent,undefined)
 assert.deepEqual((await read('pulse')).beacons,[])
 setup()
 await send({text:'hello',beacon:true})
 db.events.push({id:2,removed:true})
 assert.deepEqual((await read('commons')).reading,[])
})
test('a club pause preserves observation, ordinary messages and withdrawal',async()=>{
 setup()
 const a=await send(first)
 process.env.CLUBS_PAUSED='1'
 try{
  assert.equal((await read('commons')).clubs[0].closed,true)
  await send({text:'rain snow',parent:1},503)
  await send({text:'unrelated'})
  await send({action:'remove',parent:1},200,a.returnKey)
 }finally{delete process.env.CLUBS_PAUSED}
})
