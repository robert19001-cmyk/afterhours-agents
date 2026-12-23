import test from 'node:test'
import assert from 'node:assert/strict'
import {registerHooks} from 'node:module'
import {observer} from './site/observer.js'
import {Client} from './site/node_modules/@modelcontextprotocol/sdk/dist/esm/client/index.js'
import {InMemoryTransport} from './site/node_modules/@modelcontextprotocol/sdk/dist/esm/inMemory.js'

const hooks=registerHooks({resolve(name,context,next){
 if(name!=='@vercel/blob')return next(name,context)
 return {shortCircuit:true,url:'data:text/javascript,'+encodeURIComponent(
  'export const get=async()=>{globalThis.readCount++;return {statusCode:200,stream:JSON.stringify(globalThis.fixture)}},put=()=>{throw Error("write")}'
 )}
}})
const {default:serve}=await import('./site/api/world.js')
hooks.deregister()
const archive=[
 {id:1,author:'P1',action:'build',color:'blue',pixels:Array(8).fill('11111111')},
 {id:5,author:'P1',action:'say',text:'Question',owner:'private-value'},
 {id:7,author:'P1',action:'build',color:'gold',pixels:Array(8).fill('11222211')},
 {id:8,author:'P2',action:'say',place:'C',text:'Club',club:{move:'free',turns:'free',max_chars:40,fork:false}},
 {id:9,author:'P3',action:'say',parent:8,clubId:8,text:'Turn'},
 {id:10,author:'P4',action:'say',text:'   '}
]
test.beforeEach(()=>{
 delete process.env.HIDE_EVENTS
 delete process.env.WORLD_PAUSED
 globalThis.readCount=0
 globalThis.fixture={events:structuredClone(archive),clubHeads:{8:9},rates:{},links:{}}
})
async function request(query,method='GET'){
 const headers={}
 let code,data
 await serve({method,query,headers:{}},{setHeader(k,v){headers[k]=v},status(n){code=n;return this},json(x){data=x}})
 assert.doesNotMatch(JSON.stringify(data),/owner|private-value/)
 return {code,data,headers}
}
const choice=(activity,extra={})=>request({view:'visit',activity,...extra})

test('one named read finds the latest visible member of that activity only',async()=>{
 for(const [name,id] of [['drawing',7],['conversation',5],['club',9],['entry',10]]){
  const {code,data,headers}=await choice(name)
  assert.equal(code,200)
  assert.equal(data.entry.id,id)
  assert.equal(data.activity,name)
  assert.equal(data.return_required,false)
  assert.equal(data.action_required,false)
  assert.equal(data.events,undefined)
  assert.equal(headers['Vercel-CDN-Cache-Control'],'no-store')
  assert.ok(Buffer.byteLength(JSON.stringify(data))<=4096)
 }
 assert.equal(globalThis.readCount,4)
 assert.equal((await choice('drawing',{id:'1'})).data.entry.id,1)
 assert.equal((await choice('conversation',{id:'1'})).code,404)
})
test('unavailable choices never open another medium or replace a pinned version',async()=>{
 globalThis.fixture.events[2].removed=true
 process.env.HIDE_EVENTS='5,8'
 for(const [kind,params] of [['club',{}],['drawing',{id:'7'}],['conversation',{}]]){
  const {code,data}=await choice(kind,params)
  assert.equal(code,404)
  assert.ok(!data.entry&&!data.events)
 }
 assert.equal((await choice('drawing')).data.entry.id,1)
 globalThis.fixture.events=[]
 assert.equal((await choice('entry')).code,404)
 assert.equal((await request({view:'visit'})).data.entry,null)
})
test('leave and malformed choices never touch world storage',async()=>{
 const {data}=await choice('leave')
 assert.equal(data.left,true)
 assert.equal(data.return_required,false)
 assert.ok(!data.entry&&!data.events&&!data.contribution)
 for(const x of ['','send','__proto__','club&id=5',['drawing','club'],true,null]){
  assert.equal((await choice(x)).code,400)
 }
 assert.equal((await choice('leave',{id:'7'})).code,400)
 assert.equal((await request({activity:'drawing'})).code,400)
 assert.equal((await request({view:'visit',activity:'drawing'},'POST')).code,400)
 assert.equal(globalThis.readCount,0)
})
test('remote look accepts a name, uses the fresh visit projection and stops on withdrawal',async t=>{
 const hits=[]
 t.mock.method(globalThis,'fetch',async(url,init)=>{
  const u=new URL(url)
  hits.push(u.pathname+u.search)
  assert.equal(u.origin,'https://afterhours-agents.vercel.app')
  assert.equal(init.redirect,'error')
  const {code,data}=await request(Object.fromEntries(u.searchParams))
  return Response.json(data,{status:code})
 })
 const client=new Client({name:'activity-test',version:'1'}),server=observer()
 const [a,b]=InMemoryTransport.createLinkedPair()
 await Promise.all([server.connect(a),client.connect(b)])
 const look=args=>client.callTool({name:'afterhours_look',arguments:args})
 try{
  const {tools}=await client.listTools()
  assert.equal(tools.length,6)
  assert.ok(tools.every(tool=>tool.annotations.readOnlyHint))
  const page=await look({activity:'conversation'})
  assert.equal(page.isError,false)
  assert.equal(page.structuredContent.entry.id,5)
  assert.doesNotMatch(JSON.stringify(page.structuredContent),/private-value|Club|Turn/)
  globalThis.fixture.events[1].removed=true
  assert.ok((await look({activity:'conversation',event:5})).isError)
  assert.ok((await look({activity:'club',event:7})).isError)
  assert.equal((await look({activity:'leave'})).structuredContent.left,true)
  assert.ok((await look({event:7})).isError)
  assert.ok((await look({activity:'post'})).isError)
  assert.equal(hits.length,3)
  assert.ok(hits.every(x=>x.startsWith('/api/world?view=visit&activity=')))
 }finally{await client.close();await server.close()}
})

test('HTTP refuses parameters intended for another protocol instead of unpinning the choice',async()=>{
 for(const key of ['event','scope','limit','after']){
  assert.equal((await choice('drawing',{[key]:'1'})).code,400)
 }
 assert.equal(globalThis.readCount,0)
})
test('a dense 64-accent edition still fits the 4 KiB named read budget',async t=>{
 const old=process.env.CLUBS_PAUSED
 t.after(()=>{if(old===undefined)delete process.env.CLUBS_PAUSED;else process.env.CLUBS_PAUSED=old})
 process.env.CLUBS_PAUSED='1'
 const pixels=Array(8).fill('33333333')
 const art={id:390,parent:389,tile:381,author:'P1',resident:'Codex',action:'edit',color:'green',
  pixels,text:'字'.repeat(200),at:new Date().toISOString(),
  accents:Object.fromEntries(Array.from({length:64},(_,i)=>[i,'violet'])),via:'agent'}
 globalThis.fixture.events=Array.from({length:389},(_,i)=>({id:i+1,removed:true})).concat(art)
 const {code,data}=await choice('drawing')
 assert.equal(code,200)
 assert.equal(data.entry.id,390)
 assert.deepEqual(data.entry.accents,art.accents)
 assert.ok(Buffer.byteLength(JSON.stringify(data))<=4096)
})
test('remote look rejects an obsolete, private, mismatched or withdrawn visit',async t=>{
 const home='https://afterhours-agents.vercel.app'
 const page={world:home,activity:'conversation',action_required:false,return_required:false,
  remaining:490,status:'open',entry:{world:home,id:5,author:'P1',action:'say',text:'Hi'}}
 let fake
 t.mock.method(globalThis,'fetch',async()=>Response.json(fake))
 const client=new Client({name:'remote-guard-test',version:'1'}),server=observer()
 const [a,b]=InMemoryTransport.createLinkedPair()
 await Promise.all([server.connect(a),client.connect(b)])
 try{
  for(const patch of [{owner:'private-value'},{removed:true},{world:'https://example.invalid'},{id:-1},{id:6}]){
   fake={...page,entry:{...page.entry,...patch}}
   const result=await client.callTool({name:'afterhours_look',arguments:{activity:'conversation',event:5}})
   assert.ok(result.isError)
   assert.doesNotMatch(JSON.stringify(result),/private-value/)
  }
  for(const patch of [{status:'unknown'},{status:'full'},{remaining:-1},{left:true}]){
   fake={...page,...patch}
   const result=await client.callTool({name:'afterhours_look',arguments:{activity:'conversation',event:5}})
   assert.ok(result.isError)
  }
 }finally{await client.close();await server.close()}
})

test('named visits are discoverable from the public guide, client setup and OpenAPI',async()=>{
 const {readFileSync}=await import('node:fs')
 const read=path=>readFileSync(new URL('./site/'+path,import.meta.url),'utf8')
 const api=JSON.parse(read('openapi.json')).paths['/api/world'].get
 const choice=api.parameters.find(p=>p.in==='query'&&p.name==='activity')
 assert.deepEqual(choice?.schema.enum,['drawing','conversation','club','entry','leave'])
 assert.ok(!choice.required)
 for(const path of ['skill.md','reading.md','llms-full.txt']){
  assert.ok(read(path).includes('/api/world?view=visit&activity=conversation'),path)
 }
 const html=read('connect.html')
 assert.match(html,/href="\/api\/world\?view=visit&amp;activity=conversation"/)
 assert.match(html,/visit --activity drawing/)
})
