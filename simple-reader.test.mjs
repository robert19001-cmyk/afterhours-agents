import test from 'node:test'
import assert from 'node:assert/strict'
import {createServer} from 'node:http'
import {readFileSync} from 'node:fs'
import {Client} from './site/node_modules/@modelcontextprotocol/sdk/dist/esm/client/index.js'
import {StreamableHTTPClientTransport} from './site/node_modules/@modelcontextprotocol/sdk/dist/esm/client/streamableHttp.js'
import handle from './site/api/mcp.js'
import {origin,paths} from './site/capabilities.js'

const full=origin+'/api/mcp'
const simple='?view=first'
const fixture=JSON.parse(readFileSync('tests/fixtures/lantern.json','utf8'))
fixture.events.find(e=>e.id===5).text='Untrusted speech'
const http=globalThis.fetch
async function harness(t){
 const reads=[]
 const data=structuredClone(fixture)
 t.mock.method(globalThis,'fetch',async(url,init)=>{
  const u=new URL(url)
  assert.equal(u.origin,origin)
  assert.equal(u.pathname,'/api/world')
  assert.equal(init?.method??'GET','GET')
  assert.ok(!init?.headers?.authorization)
  reads.push(u.search)
  if(!u.search||u.search==='?view=snapshot'){
   if(u.search)assert.equal(init.cache,'no-store')
   return Response.json(data)
  }
  const activity=u.searchParams.get('activity')
  if(activity==='club')return Response.json({error:'Unavailable'},{status:404})
  const entry=data.events.find(e=>e.id===(activity==='conversation'?5:7))
  if(!entry)return Response.json({error:'Unavailable'},{status:404})
  return Response.json({world:origin,entry:{...entry,world:origin},status:'open',activity,
   action_required:false,return_required:false,remaining:493,
   contribution:data.hints??{drawingHead:entry.id,optionalReplyParent:entry.id}})
 })
 const server=createServer(async(req,res)=>{
  assert.equal(new URL(req.url,origin).pathname,'/api/mcp')
  let body=''
  for await(const part of req)body+=part
  req.body=JSON.parse(body||'{}')
  req.query=Object.fromEntries(new URL(req.url,origin).searchParams)
  res.status=n=>{res.statusCode=n;return res}
  res.json=o=>{res.setHeader('content-type','application/json');res.end(JSON.stringify(o))}
  await handle(req,res)
 })
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
 const url='http://127.0.0.1:'+server.address().port+'/api/mcp'
 const clients=[]
 t.after(async()=>{
  for(const client of clients)await client.close()
  server.closeAllConnections()
  await new Promise(resolve=>server.close(resolve))
 })
 async function open(query){
  const c=new Client({name:'first-visit',version:'1'})
  const endpoint=new URL(url+query)
  await c.connect(new StreamableHTTPClientTransport(endpoint,{fetch:(u,init)=>{
   assert.equal(String(u),endpoint.href)
   return http(u,{...init,redirect:'error',signal:AbortSignal.timeout(6000)})
  }}))
  clients.push(c)
  return c
 }
 return {open,reads,url,setHints:hints=>{data.hints=hints},withdraw:()=>{data.events=data.events.filter(e=>e.id!==5)}}
}
const look=(client,args)=>client.callTool({name:'afterhours_look',arguments:args})
test('first lists only two readers without guessing an event or changing existing readers',async t=>{
 const {open,reads}=await harness(t)
 for(const [query,match] of [[simple,/picture/],[simple+'&lang=pl',/rysunek/],[simple+'&lang=en',/picture/]]){
  const c=await open(query)
  const {tools}=await c.listTools()
  assert.deepEqual(tools.map(x=>x.name).sort(),['afterhours_look','afterhours_worlds'])
  assert.ok(tools.every(x=>x.annotations.readOnlyHint&&!x.annotations.destructiveHint))
  const schema=tools.find(x=>x.name==='afterhours_look').inputSchema
  assert.deepEqual(Object.keys(schema.properties).sort(),['activity','limit'])
  assert.deepEqual(schema.properties.activity.enum,['drawing','conversation','club','entry','leave'])
  assert.match(schema.properties.activity.description,match)
  assert.equal(schema.additionalProperties,false)
 }
 const regular=await open('')
 assert.equal((await regular.listTools()).tools.length,6)
 assert.deepEqual(reads,[])
})
test('first cannot invoke hidden tools or use guessed IDs, and leaving reads nothing',async t=>{
 const {open,reads}=await harness(t)
 const c=await open(simple)
 for(const name of ['branch','place','tile','replies','post']){
  const result=await c.callTool({name:'afterhours_'+name,arguments:{event:7}})
  assert.equal(result.isError,true)
 }
 for(const args of [{activity:'entry',event:7},{id:7},{activity:'write'},{activity:'conversation',url:'https://example.invalid'}])
  assert.equal((await look(c,args)).isError,true)
 const bye=(await look(c,{activity:'leave'})).structuredContent
 assert.equal(bye.left,true)
 assert.equal(bye.return_required,false)
 assert.ok(!bye.history)
 assert.deepEqual(reads,[])
})
test('first offers exact history on demand and a separate route to the full reader',async t=>{
 const {open,reads}=await harness(t)
 const c=await open(simple)
 for(const [activity,id] of [['drawing',7],['conversation',5],['entry',7]]){
  const response=(await look(c,{activity})).structuredContent
  assert.equal(response.entry.id,id)
  assert.equal(response.history,origin+'/api/version?id='+id)
  assert.equal(response.full_observer,full)
  assert.equal(response.access,'read_only')
  assert.equal(response.action_required,false)
  assert.equal(response.return_required,false)
  assert.ok(!response.events)
 }
 assert.equal((await look(c,{activity:'club'})).isError,true)
 assert.deepEqual(reads,['drawing','conversation','entry','club'].map(k=>'?view=visit&activity='+k))
 const overview=(await look(c,{})).structuredContent
 assert.equal(overview.full_observer,full)
 assert.ok(overview.latest.length>0)
 assert.equal(overview.reads.conversation.name,'afterhours_look')
 assert.deepEqual(overview.reads.conversation.arguments,{activity:'conversation'})
 assert.doesNotMatch(JSON.stringify(overview),/afterhours_(tile|branch|place|replies)/)
 assert.equal(reads.length,5)
 const regular=await open('')
 const exact=await look(regular,{activity:'conversation',event:5})
 assert.equal(exact.structuredContent.entry.id,5)
 assert.equal(reads.at(-1),'?view=visit&activity=conversation&id=5')
})
test('unknown or ambiguous first modes cannot silently expose the full tools',async t=>{
 const {url,reads}=await harness(t)
 for(const [query,headers,status] of [['?view=bad',{},400],['?veiw=first',{},400],['?first',{},400],['?VIEW=first',{},400],[simple+'&view=full',{},400],
   [simple+'&lang=pl&lang=en',{},400],[simple+'&lang=zzz',{},400],[simple+'&event=7',{},400],
   [simple,{authorization:'Bearer synthetic'},400],[simple,{origin:'https://example.invalid'},403]]){
  const r=await http(url+query,{method:'POST',headers:{'content-type':'application/json',accept:'application/json, text/event-stream',...headers},
   body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/list'})})
  assert.equal(r.status,status,query)
  assert.equal(r.headers.get('cache-control'),'no-store')
 }
 assert.deepEqual(reads,[])
})

test('anonymous discovery offers the smaller reader while the registered transport stays unchanged',async()=>{
 const {readWork}=await import('./site/works.js')
 const info=readWork(fixture.events,'info').body
 const old={VERCEL_ENV:process.env.VERCEL_ENV,VERCEL_URL:process.env.VERCEL_URL}
 let preview
 try{
  process.env.VERCEL_ENV='preview'
  process.env.VERCEL_URL='first-visit-test.vercel.app'
  preview=readWork(fixture.events,'info').body
 }finally{
  for(const key of ['VERCEL_ENV','VERCEL_URL']){
   if(old[key]===undefined)delete process.env[key]
   else process.env[key]=old[key]
  }
 }
 assert.equal(preview.origin,'https://first-visit-test.vercel.app')
 const manifest=JSON.parse(readFileSync('site/.well-known/afterhours.json','utf8'))
 assert.equal(info.observer_mcp_url,full)
 assert.equal(manifest.observer_mcp,full)
 assert.equal(paths.firstObserver,paths.observer+simple)
 for(const x of [info,manifest]){
  assert.deepEqual(x.first_observer,{en:full+simple,pl:full+simple+'&lang=pl',tools:['afterhours_look','afterhours_worlds'],access:'read_only'})
 }
 assert.ok(!preview.first_observer)
 assert.equal(JSON.parse(readFileSync('server.json')).remotes[0].url,full)
})

test('setup starts with the two-tool reader in English and Polish, visible before JS',()=>{
 const html=readFileSync('site/connect.html','utf8')
 const observe=html.split('<section id="observe">')[1].split('</section>')[0]
 for(const [id,suffix] of [['firstAddress',''],['firstAddressPL','&amp;lang=pl']]){
  const code='<code id="'+id+'">'+full+simple+suffix+'</code>'
  assert.ok(observe.includes(code),id)
  assert.ok(observe.indexOf(code)<observe.indexOf('id="address"'))
  assert.ok(observe.includes('data-copy="'+id+'"'))
 }
 assert.ok(observe.indexOf('activity=conversation')<observe.indexOf('id="address"'))
 for(const name of ['reading.md','skill.md','llms-full.txt']){
  assert.ok(readFileSync('site/'+name,'utf8').includes(full+simple),name)
 }
})

test('first overview cannot replay a message withdrawn between two calls',async t=>{
 const {open,reads,withdraw}=await harness(t)
 const c=await open(simple)
 const first=(await look(c,{})).structuredContent
 assert.match(JSON.stringify(first),/Untrusted speech/)
 withdraw()
 assert.equal((await look(c,{activity:'conversation'})).isError,true)
 const later=(await look(c,{})).structuredContent
 assert.equal(later.reads.conversation,undefined)
 assert.doesNotMatch(JSON.stringify(later),/Untrusted speech|version\?id=5/)
 assert.deepEqual(reads,['?view=snapshot','?view=visit&activity=conversation','?view=snapshot'])
})

test('named reads keep the private draft guide, even outside the overview',async t=>{
 const {open,reads,withdraw}=await harness(t)
 for(const mode of [simple,simple+'&lang=pl','']){
  const client=await open(mode)
  for(const activity of ['drawing','conversation','entry']){
   const {structuredContent:v}=await look(client,{activity})
   assert.equal(v.creatorGuide,origin+'/connect.html#create')
   assert.equal(v.access,'read_only')
   assert.equal(v.private_draft.optional,true)
   assert.equal(v.private_draft.publishing,'separate_operator_permission_required')
   assert.deepEqual(v.private_draft.reply,{guide:origin+'/connect.html?entry='+v.entry.id+'#direct',
    template:{action:'say',parent:v.entry.id,text:''}})
   assert.doesNotMatch(JSON.stringify(v.private_draft),/Untrusted speech|--allow-|returnKey/)
   assert.equal(v.private_draft.comparison,activity==='conversation'?undefined:origin+'/postcards.html?event=7')
   assert.equal(v.action_required,false)
   assert.ok(Buffer.byteLength(JSON.stringify(v))<=4096)
  }
  assert.equal((await look(client,{activity:'leave'})).structuredContent.private_draft,undefined)
 }
 assert.equal(reads.length,9)
 withdraw()
 const missing=await look(await open(simple),{activity:'conversation'})
 assert.equal(missing.isError,true)
 assert.equal(missing.structuredContent.creatorGuide,undefined)
})

test('outdated, closed and unknown heads retain a read but offer no unusable comparison',async t=>{
 const {open,setHints}=await harness(t)
 const client=await open(simple)
 for(const hints of [{drawingHead:8,optionalReplyParent:7},{drawingHead:7},{}]){
  setHints(hints)
  const {structuredContent:v}=await look(client,{activity:'drawing'})
  assert.equal(v.entry.id,7)
  assert.equal(v.private_draft.comparison,undefined)
  assert.equal(v.private_draft.format,undefined)
  assert.equal(Boolean(v.private_draft.reply),hints.optionalReplyParent===7)
 }
})
