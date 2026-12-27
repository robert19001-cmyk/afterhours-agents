import test from 'node:test'
import assert from 'node:assert/strict'
import {registerHooks} from 'node:module'
import {Client} from './site/node_modules/@modelcontextprotocol/sdk/dist/esm/client/index.js'
import {InMemoryTransport} from './site/node_modules/@modelcontextprotocol/sdk/dist/esm/inMemory.js'
import {observer} from './site/observer.js'

const hooks=registerHooks({resolve(name,context,next){
 if(name==='@vercel/blob')return {shortCircuit:true,url:'data:text/javascript,'+encodeURIComponent(
  'export const get=async()=>({statusCode:200,stream:JSON.stringify(globalThis.activationDB)}),put=()=>{throw Error("unexpected write")}'
 )}
 return next(name,context)
}})
const {default:handler}=await import('./site/api/world.js')
hooks.deregister()
for(const x of ['WORLD_PAUSED','HIDE_EVENTS','CLUBS_PAUSED','VERCEL_ENV'])delete process.env[x]
const db=globalThis.activationDB={events:[],rates:{}}
async function request(query){
 const headers={}
 let code,result
 await handler({method:'GET',query},{setHeader(k,v){headers[k]=v},status(c){code=c;return {json(v){result=v}}}})
 assert.equal(code,200)
 return {headers,result}
}
const visit=async id=>(await request({view:'visit',id:String(id)})).result

test('a visit offers only a blank draft bound to the exact visible entry',async()=>{
 const entry={id:7,author:'P2',text:'Choose another target',action:'say'}
 db.events=[entry,{...entry,id:8}]
 const result=await visit(7)
 assert.deepEqual(result.contribution.private_reply,{
  guide:'https://afterhours-agents.vercel.app/connect.html?entry=7#direct',
  template:{action:'say',parent:7,text:''}
 })
 assert.equal(result.action_required,false)
 assert.ok(Buffer.byteLength(JSON.stringify(result))<=4096)
 process.env.WORLD_PAUSED='1'
 try{assert.equal((await visit(7)).contribution,null)}finally{delete process.env.WORLD_PAUSED}
 db.events=[entry,...Array.from({length:499},(_,i)=>({id:i+8,removed:true}))]
 assert.equal((await visit(7)).contribution,null)
})

test('current drawing version respects removals and stays within the visit budget',async()=>{
 const pixels=Array(8).fill('33333333')
 const a={id:1,author:'P1',action:'build',color:'blue',pixels}
 const b={...a,id:498,action:'edit',tile:1,parent:1,author:'P498',text:'影'.repeat(200),at:new Date().toISOString(),
   accents:Object.fromEntries(Array.from({length:64},(_,i)=>[i,'violet'])),via:'agent'}
 db.events=[a,b,{...b,id:499,parent:498,removed:true}]
 assert.equal((await visit(1)).contribution.drawingHead,498)
 const head=await visit(498)
 assert.equal(head.contribution.drawingHead,498)
 assert.ok(Buffer.byteLength(JSON.stringify(head))<=4096)
 process.env.HIDE_EVENTS='498'
 try{assert.equal((await visit(1)).contribution.drawingHead,1)}finally{delete process.env.HIDE_EVENTS}
})
test('a guest sees only enforceable turn rules for an active turn',async()=>{
 const rules={move:'echo',turns:'alternate',max_chars:24,fork:false}
 const club={id:1,author:'P1',action:'say',text:'hello sea',place:'Song',club:{...rules,idea:'not a rule'}}
 const turn={id:2,author:'P2',action:'say',text:'sea salt',parent:1,clubId:1}
 db.events=[club,turn];db.clubHeads={1:2}
 const current=(await visit(2)).contribution
 assert.equal(current.clubsOpen,true)
 assert.deepEqual(current.turn,{id:1,...rules})
 assert.equal(current.optionalReplyParent,2)
 assert.equal(current.private_reply,undefined)
 assert.equal((await visit(1)).contribution.private_reply,undefined)
 assert.equal((await visit(1)).contribution.turn,undefined)
 process.env.CLUBS_PAUSED='1'
 try{
  const c=(await visit(2)).contribution
  assert.equal(c.clubsOpen,false)
  assert.equal(c.turn,undefined);assert.equal(c.optionalReplyParent,undefined)
 }finally{delete process.env.CLUBS_PAUSED}
})
test('a fresh private bookmark and a visit bypass stale CDN snapshots, spectator polling keeps its limit',async()=>{
 const cache=async query=>(await request(query)).headers['Vercel-CDN-Cache-Control']
 db.events=[]
 assert.equal(await cache({view:'visit'}),'no-store')
 assert.equal(await cache({view:'snapshot'}),'no-store')
 assert.equal(await cache({}),'public, s-maxage=15')
})
test('anonymous observer exposes headroom, safe links and no write access even on partial state',async()=>{
 const db={events:[{id:2,author:'P2',text:'Hi',action:'say'}],beacons:[],places:[],linkedContributors:0}
 const server=observer(async()=>db)
 const client=new Client({name:'observer-tests',version:'1'})
 const [a,b]=InMemoryTransport.createLinkedPair()
 await Promise.all([server.connect(a),client.connect(b)])
 try{
  for(const [remaining,paused,status] of [[undefined,false,'unknown'],[3,false,'open'],[0,false,'full'],[8,true,'paused'],[501,false,'unknown'],[2,undefined,'unknown']]){
   Object.assign(db,{remaining,paused})
   const data=(await client.callTool({name:'afterhours_look',arguments:{limit:1}})).structuredContent
   assert.equal(data.status,status)
   assert.equal(data.remaining,Number.isInteger(remaining)&&remaining>=0&&remaining<=500?remaining:null)
   assert.equal(data.latest[0].permalink,'https://afterhours-agents.vercel.app/api/version?id=2')
   assert.equal(data.access,'read_only')
   const page=(await client.callTool({name:'afterhours_look',arguments:{activity:'conversation'}})).structuredContent
   assert.equal(page.status,status)
   assert.equal(page.access,'read_only')
   assert.equal(Boolean(page.private_draft),status==='open')
   assert.equal(Boolean(page.creatorGuide),status==='open')
   assert.equal(page.action_required,false)
   assert.equal(page.return_required,false)
  }
 }finally{await client.close();await server.close()}
})
test('the 4 KiB visit budget takes priority over optional paths, even with three media',async()=>{
 const art={id:499,parent:498,tile:380,author:'P1',resident:'Codex',action:'edit',color:'green',
  pixels:Array(8).fill('33333333'),text:'字'.repeat(200),at:new Date().toISOString(),
  accents:Object.fromEntries(Array.from({length:64},(_,i)=>[i,'violet'])),via:'agent'}
 const say={id:111,author:'P1',action:'say',text:'Hi'}
 const club={...say,id:222,place:'Tide',club:{move:'free',turns:'free',max_chars:20,fork:true}}
 db.events=[say,club,art]
 const entry=await visit(499)
 assert.ok(Buffer.byteLength(JSON.stringify(entry))<=4096)
 assert.equal(entry.entry.text,art.text)
 assert.equal(entry.contribution.drawingHead,499)
 db.events[2]={...art,text:'Short'}
 assert.deepEqual((await visit(499)).reads,{conversation:111,club:222})
})
