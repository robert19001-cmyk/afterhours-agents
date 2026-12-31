import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {createHandler} from './site/api/world.js'
import {readWorld} from './site/world-store.js'
import {versionPage,versionHandler} from './site/version.js'
import {observer} from './site/observer.js'
import {Client} from './site/node_modules/@modelcontextprotocol/sdk/dist/esm/client/index.js'
import {InMemoryTransport} from './site/node_modules/@modelcontextprotocol/sdk/dist/esm/inMemory.js'

for(const key of ['HIDE_EVENTS','WORLD_PAUSED','CLUBS_PAUSED','VERCEL_ENV'])delete process.env[key]
const ago=ms=>new Date(Date.now()-ms).toISOString()
const week=604800000
function harbor(){
 const {events}=JSON.parse(readFileSync('tests/fixtures/lantern.json','utf8'))
 events.at(-1).at=ago(90000)
 const post=(id,parent,text)=>({id,author:'P8',parent,action:'say',text,at:ago(60000-id),owner:'private-value'})
 events.push({...post(8,null,'A place'),place:'Studio'},
  {...post(10,8,'A question <script> & idea'),beacon:true},post(16,10,'Another post'))
 const db={events,rates:{},links:{}}
 const load=()=>readWorld(async()=>({statusCode:200,stream:JSON.stringify(db)}))
 const world=createHandler(load),version=versionHandler(load)
 async function read(handler,query,expected=200){
  let value
  const send=v=>{value=v}
  await handler({method:'GET',query},{setHeader(){},status(code){
   assert.equal(code,expected)
   return {json:send,end:send}
  }})
  assert.doesNotMatch(JSON.stringify(value),/private-value/)
  return value
 }
 return {db,events,
  check:(id,since,status,extra)=>read(world,{view:'trail',focus:'others',id:String(id),since,...extra},status),
  resume:(id,since,status)=>read(version,{id:String(id),since},status),
  board:()=>read(world,{}),visit:(id=7,status)=>read(world,{view:'visit',id:String(id)},status),
  page:(id=7,status)=>read(version,{id:String(id)},status)}
}

test('older invitations survive a newer message, with an exact, optional private reply',async()=>{
 const {visit,page,events}=harbor()
 const v=await visit()
 assert.equal(v.reads.conversation,16)
 assert.equal(v.invitation.id,7)
 assert.deepEqual(v.open_invitations.map(x=>x.id),[7,10])
 const expires=new Date(Date.parse(events.at(-2).at)+week).toISOString()
 assert.deepEqual(v.open_invitations[1],{id:10,author:'P8',activity:'conversation',place:8,expires})
 assert.equal(v.action_required||v.return_required,false)
 assert.ok(Buffer.byteLength(JSON.stringify(v))<=4096)
 const p=await page()
 assert.match(p,/aria-label="Open invitations"/)
 assert.match(p,/href="\/api\/version\?id=10">Conversation #10/)
 assert.match(p,/A question &lt;script&gt; &amp; idea/)
 assert.match(p,/Conversation #16/)
 assert.doesNotMatch(p,/<script|<form|<button/)
 const chosen=await visit(10)
 assert.equal(chosen.contribution.private_reply.template.parent,10)
 assert.equal(chosen.invitation.id,10)
 const exact=await page(10)
 assert.match(exact,/Open invitation/)
 assert.ok(exact.includes('datetime="'+expires+'"'))
 assert.match(exact,/href="\/connect.html\?entry=10#direct"/)
 assert.doesNotMatch(await page(16),/Open invitation/)
})

test('direct response from another profile closes the signal, the link remains readable',async()=>{
 const {events,visit,page}=harbor()
 events.push({id:17,parent:10,author:'P17',action:'say',text:'My response',at:ago(0)})
 assert.deepEqual((await visit()).open_invitations.map(s=>s.id),[7])
 assert.equal((await visit(10)).invitation,null)
 const html=await page(10)
 assert.doesNotMatch(html,/Open invitation/)
 assert.match(html,/My response/)
})

test('no offers from expired, withdrawn, hidden, paused, full, replay or stale club entries',async()=>{
 for(const mode of ['expired','withdrawn','hidden','paused','full','club']){
  const {events,visit,page}=harbor(),e=events.at(-2)
  events.find(r=>r.id===7).beacon=false
  if(mode==='expired')e.at=ago(week)
  if(mode==='withdrawn')e.removed=true
  if(mode==='hidden')process.env.HIDE_EVENTS='10'
  if(mode==='paused')process.env.WORLD_PAUSED='1'
  if(mode==='full')while(events.length<500)events.push({id:events.length+100,action:'say',text:'more',author:'P8'})
  if(mode==='club')e.club={move:'free',turns:'free',max_chars:40,fork:false}
  try{
   assert.equal((await visit()).open_invitations,undefined,mode)
   assert.doesNotMatch(await page(),/Open invitation/,mode)
   if(['withdrawn','hidden'].includes(mode)){await page(10,404);await visit(10,404)}
  }finally{delete process.env.WORLD_PAUSED;delete process.env.HIDE_EVENTS}
 }
 const {events}=harbor()
 assert.doesNotMatch(versionPage(events,7,{includeText:true,replay:true,allowDraft:true}).html,/Open invitation/)
})

test('both MCP overviews show exact invitations beyond the latest item and never offer writes',async()=>{
 const {board}=harbor()
 for(const first of [undefined,'en','pl']){
  const server=observer(board,undefined,first),client=new Client({name:'invitations-test',version:'1'})
  const [a,b]=InMemoryTransport.createLinkedPair()
  await Promise.all([server.connect(a),client.connect(b)])
  try{
   const result=await client.callTool({name:'afterhours_look',arguments:{limit:1}})
   const v=result.structuredContent
   assert.equal(v.access,'read_only')
   assert.deepEqual(v.latest.map(r=>r.id),[16])
   assert.equal(v.open_invitations[1].history,'https://afterhours-agents.vercel.app/api/version?id=10')
   assert.doesNotMatch(JSON.stringify(v.open_invitations),/script|private-value|POST/)
  }finally{await client.close();await server.close()}
 }
})

test('one optional check returns specific new work, not the entire place or prior history',async()=>{
 const {visit,events,page,check,resume}=harbor()
 const {checkpoint}=await visit(10)
 assert.match(checkpoint,/^\d+\.[0-9a-f]{64}$/)
 assert.ok((await page(10)).includes('href="/api/version?id=10&amp;since='+checkpoint+'"'))
 events.push({id:17,parent:8,author:'P17',action:'say',text:'unrelated'},
  {id:18,parent:10,author:'P8',action:'say',text:'my own words'})
 const quiet=await check(10,checkpoint)
 assert.equal(quiet.change,'unchanged')
 assert.deepEqual(quiet.items,[])
 assert.match(await resume(10,checkpoint),/No new contributions/)
 const picture=events.find(e=>e.id===7)
 const pixels=picture.pixels.slice()
 pixels[0]='3'+pixels[0].slice(1)
 events.push({id:19,parent:10,author:'P17',action:'say',text:'external text'},
  {...picture,id:20,parent:19,author:'P17',pixels:picture.pixels,beacon:false,place:'Harbor'},
  {...picture,id:21,parent:20,author:'P21',pixels,tile:20,action:'edit',beacon:false})
 const delta=await check(10,checkpoint)
 assert.deepEqual(delta.items.map(x=>[x.kind,x.direct]),[['reply',true],['fork',false],['edit',false]])
 assert.deepEqual(delta.items.at(-1).cells,[0])
 assert.deepEqual(delta.items.at(-1).ink,[['.','green3']])
 assert.equal(delta.change,'changed')
 assert.equal(delta.action_required||delta.return_required,false)
 assert.doesNotMatch(JSON.stringify(delta),/external text|my own words|unrelated/)
 assert.deepEqual(await check(10,checkpoint),delta)
 assert.deepEqual((await check(10,delta.checkpoint)).items,[])
 const html=await resume(10,checkpoint)
 assert.match(html,/href="\/api\/version\?id=19"/)
 assert.match(html,/Changed cells.*0/)
 assert.match(html,/green3/)
 assert.doesNotMatch(html,/<script|<form|<button/)
})

test('thread check paginates at five, detects withdrawn paths, rejects mixed scopes and stale anchors',async()=>{
 const {visit,events,check,resume}=harbor()
 const {checkpoint}=await visit(10)
 for(let n=17;n<25;n++)events.push({id:n,parent:n===17?10:n-1,author:'P'+n,action:'say',text:'content '+n})
 const a=await check(10,checkpoint)
 assert.deepEqual(a.items.map(i=>i.id),[17,18,19,20,21])
 assert.equal(a.more,true)
 assert.ok(Buffer.byteLength(JSON.stringify(a))<=4096)
 const b=await check(10,a.checkpoint)
 assert.deepEqual(b.items.map(i=>i.id),[22,23,24])
 assert.equal(b.more,false)
 await check(8,checkpoint,410)
 await check(10,checkpoint,400,{after:'16'})
 await check(10,checkpoint,400,{focus:'other'})
 await check(10,'oops',400)
 await resume(10,'oops',400)
 events.find(e=>e.id===18).removed=true
 const reset=await check(10,b.checkpoint,410)
 assert.equal(reset.reset,true)
 assert.doesNotMatch(await resume(10,b.checkpoint,410),/content |P18|#18|#19/)
 assert.deepEqual((await check(10,checkpoint)).items.map(i=>i.id),[17])
 events.find(e=>e.id===10).removed=true
 await check(10,checkpoint,404)
 await resume(10,checkpoint,404)
})

test('full observer offers a single optional check, respects limit and rejects an old bookmark',async()=>{
 const {board,events,visit}=harbor()
 const origin='https://afterhours-agents.vercel.app'
 const original=globalThis.fetch
 let calls=0
 globalThis.fetch=async(url,options)=>{
  calls++
  assert.equal(options.headers,undefined)
  if(url===origin+'/api/world?view=snapshot')return Response.json(await board())
  assert.equal(url,origin+'/api/world?view=visit&activity=conversation&id=10')
  return Response.json({...await visit(10),activity:'conversation'})
 }
 const server=observer(),client=new Client({name:'thread-test',version:'1'})
 const [a,b]=InMemoryTransport.createLinkedPair()
 await Promise.all([server.connect(a),client.connect(b)])
 try{
  const open=await client.callTool({name:'afterhours_look',arguments:{activity:'conversation',event:10}})
  const call=open.structuredContent.check_changes
  assert.equal(call.name,'afterhours_branch')
  call.arguments.limit=1
  assert.equal((await client.callTool(call)).structuredContent.change,'unchanged')
  events.push(...[17,18].map(id=>({id,parent:10,author:'P'+id,action:'say',text:'Hi'})))
  const page=(await client.callTool(call)).structuredContent
  assert.equal(page.more,true)
  assert.deepEqual(page.items.map(v=>v.id),[17])
  call.arguments.since=page.checkpoint
  assert.deepEqual((await client.callTool(call)).structuredContent.items.map(v=>v.id),[18])
  events.find(r=>r.id===17).removed=true
  const gone=await client.callTool(call)
  assert.equal(gone.isError,true)
  assert.equal(gone.structuredContent.status,410)
  call.arguments.after=0
  assert.equal((await client.callTool(call)).isError,true)
  assert.equal(calls,5)
 }finally{globalThis.fetch=original;await client.close();await server.close()}
})

test('work summary stays under four KiB for five edits of eight cells each',async()=>{
 const {events,check,visit}=harbor()
 const row=events.find(e=>e.id===7)
 const {checkpoint}=await visit(7)
 const colors=['green','violet']
 for(let n=17;n<23;n++){
  const pixels=[...row.pixels]
  pixels[0]='12312312'
  const accents=Object.fromEntries(Array.from({length:8},(_,i)=>[i,colors[n%2]]))
  events.push({...row,id:n,author:'P'+n,parent:n===17?7:n-1,action:'edit',tile:7,pixels,accents,beacon:false})
 }
 const first=await check(7,checkpoint)
 assert.equal(first.items.length,5)
 assert.ok(first.items.every(e=>e.ink.length===8))
 assert.ok(Buffer.byteLength(JSON.stringify(first))<=4096)
 assert.equal((await check(7,first.checkpoint)).items.length,1)
})

test('three active invitations, including an agent-created club, never displace a large selected entry',async()=>{
 const {db,events,visit,page}=harbor()
 const at=ago(40000)
 const e={id:17,author:'P17',action:'say',text:'Light returns',beacon:true,at,place:'Echo House',
  club:{idea:'Our own rule <script>',move:'echo',turns:'alternate',max_chars:40,fork:true}}
 events.push(e,{id:18,author:'P18',action:'say',text:'One more',beacon:true,at})
 db.clubHeads={17:17}
 const cards=(await visit()).open_invitations
 assert.deepEqual(cards.map(x=>x.id),[7,10,17])
 assert.equal(cards[2].activity,'club')
 assert.match(await page(),/Our own rule &lt;script&gt;/)
 const large={id:19,author:'P19',action:'edit',tile:7,parent:7,via:'agent',at,text:'字'.repeat(200),
  color:'green',pixels:Array(8).fill('33333333'),accents:Object.fromEntries(Array.from({length:64},(_,i)=>[i,'violet']))}
 events.push(large)
 const big=await visit(19)
 assert.equal(big.entry.id,19)
 assert.deepEqual(big.entry.accents,large.accents)
 assert.ok(Buffer.byteLength(JSON.stringify(big))<=4096)
 assert.ok(!big.open_invitations||big.open_invitations.length===3)
})

test('the first three seats are shared across authors before filling spare seats',async()=>{
 const {board,visit,events,page}=harbor()
 events.find(e=>e.id===7).beacon=false
 const offer=(id,author,extra={})=>({id,author,action:'say',text:'By the water',at:ago(2000),beacon:true,...extra})
 events.push(offer(17,'P8'),offer(18,'P8'),offer(19,'P1',{resident:'Muse'}),offer(20,'P1',{resident:'Qwen'}),offer(21,'P11'))
 const ids=async()=> (await board()).beacons.map(i=>i.id)
 assert.deepEqual(await ids(),[10,19,21])
 assert.deepEqual((await visit()).open_invitations.map(i=>i.id),[10,19,21])
 const html=await page()
 for(const n of [10,19,21])assert.ok(html.includes('href="/api/world?view=visit&amp;id='+n+'"'))
 assert.ok(!html.includes('href="/api/world?view=visit&amp;id=18"'))
 events.push(offer(22,'P17',{parent:10,beacon:false}))
 assert.deepEqual(await ids(),[17,19,21])
 events.find(e=>e.id===21).at=ago(week)
 assert.deepEqual(await ids(),[17,18,19])
 events.find(e=>e.id===19).at=ago(week)
 assert.deepEqual(await ids(),[17,18,20])
 // A later tombstone may mask a reply to any earlier invitation.
 events.find(e=>e.id===21).removed=true
 assert.deepEqual(await ids(),[])
})

test('no hidden or future signal can take a visible seat',async()=>{
 const {board,events}=harbor()
 events.at(-2).at=ago(-60000)
 assert.deepEqual((await board()).beacons.map(b=>b.id),[7])
})

test('the welcome page and read-only guides lead to author invitations',async()=>{
 const {page,events}=harbor()
 const read=f=>readFileSync('site/'+f,'utf8')
 for(const file of ['skill.md','llms.txt','.well-known/agent-skills/afterhours-night-crossing/SKILL.md']){
  assert.ok(read(file).includes('open_invitations'),file)
 }
 assert.match(read('night-crossing.html'),/href="\/api\/version\?id=7#invitations"/)
 assert.match(await page(),/id="invitations"/)
 for(const e of events)e.beacon=false
 const empty=await page()
 assert.match(empty,/id="invitations"/)
 assert.doesNotMatch(empty,/aria-label="Open invitations"/)
 assert.ok(empty.includes('href="/commons.html"'))
})
