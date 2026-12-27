import test from 'node:test'
import assert from 'node:assert/strict'
import {createServer} from 'node:http'
import {readFileSync} from 'node:fs'
import {Client} from './site/node_modules/@modelcontextprotocol/sdk/dist/esm/client/index.js'
import {StreamableHTTPClientTransport} from './site/node_modules/@modelcontextprotocol/sdk/dist/esm/client/streamableHttp.js'
import {catalogPath,catalogType,cardType,checkRuntime} from './lab/discovery/candidates.mjs'
import {origin} from './site/capabilities.js'
import handle from './site/api/mcp.js'

test('public MCP over loopback HTTP negotiates, reads and refuses credentials', async t=>{
 const fixture=readFileSync(new URL('./tests/fixtures/lantern.json',import.meta.url))
 const fetchLocal=globalThis.fetch
 const loads=[]
 t.mock.method(globalThis,'fetch',async (url,options)=>{
  loads.push([url,options?.method??'GET',new Headers(options?.headers).has('authorization')])
  return new Response(fixture)
 })
 const oldEnv=process.env.VERCEL_ENV
 delete process.env.VERCEL_ENV
 t.after(()=>{if(oldEnv!==undefined)process.env.VERCEL_ENV=oldEnv})
 const asset=path=>readFileSync(new URL('./site'+path,import.meta.url))
 const config=JSON.parse(asset('/vercel.json'))
 const methods=[]
 const server=createServer(async(req,res)=>{
  const route=config.headers.find(h=>h.source===req.url)
  if(req.method==='GET' && route && !req.headers.authorization && !req.headers.cookie){
   const path=config.rewrites.find(r=>r.source===req.url)?.destination??req.url
   for(const {key,value} of route.headers)res.setHeader(key,value)
   res.end(asset(path))
   return
  }
  if(req.url!=='/api/mcp'){res.writeHead(404).end();return}
  let data=''
  for await(const part of req)data+=part
  req.body=JSON.parse(data||'{}')
  methods.push(req.body.method??req.method)
  res.status=code=>{res.statusCode=code;return res}
  res.json=value=>{res.setHeader('content-type','application/json');res.end(JSON.stringify(value))}
  await handle(req,res)
 })
 await new Promise((resolve,reject)=>server.once('error',reject).listen(0,'127.0.0.1',resolve))
 t.after(()=>new Promise(resolve=>{server.close(resolve);server.closeAllConnections()}))
 // Map only this release's origin to a disposable local port. Never follow redirects.
 const local=url=>{
  const parsed=new URL(url)
  assert.equal(parsed.origin,origin)
  assert.ok(!parsed.username&&!parsed.password&&!parsed.search&&!parsed.hash)
  return new URL('http://127.0.0.1:'+server.address().port+parsed.pathname)
 }
 async function document(url,type){
  const res=await fetchLocal(local(url),{redirect:'error',credentials:'omit',signal:AbortSignal.timeout(3000)})
  assert.equal(res.status,200)
  assert.equal(res.headers.get('content-type'),type)
  return res.json()
 }
 const catalog=await document(origin+catalogPath,catalogType)
 const card=await document(catalog.entries.find(e=>e.type===cardType).url,cardType)
 const endpoint=local(card.remotes.find(r=>r.type==='streamable-http').url)
 const client=new Client({name:'observer-loopback',version:'1.0.0'})
 const calls=[]
 async function request(url,opts){
  assert.equal(String(url),endpoint.href)
  const start=performance.now()
  const response=await fetchLocal(endpoint,{...opts,redirect:'error',signal:AbortSignal.timeout(5000)})
  const bytes=(await response.clone().arrayBuffer()).byteLength
  calls.push([opts.body?JSON.parse(opts.body).method:opts.method,response.status,bytes,Math.round(performance.now()-start)])
  return response
 }
 const transport=new StreamableHTTPClientTransport(endpoint,{fetch:request})
 try{
  await client.connect(transport)
  checkRuntime({catalog,card},client.getServerVersion())
  assert.equal(transport.protocolVersion,'2025-11-25')
  const {tools}=await client.listTools()
  assert.equal(tools.length,6)
  assert.ok(tools.every(tool=>tool.annotations.readOnlyHint&&!tool.annotations.destructiveHint))
  const read=async(name,args)=>(await client.callTool({name,arguments:args})).structuredContent
  const tool=suffix=>tools.find(tool=>tool.name.endsWith(suffix)).name
  const look=await read(tool('_look'),{limit:3})
  const drawing=look.latest.find(item=>item.action==='edit')
  const tile=await read(tool('_tile'),{event:drawing.id})
  assert.deepEqual(tile.events.map(e=>e.id),[3,4,6])
  assert.deepEqual(methods.filter(m=>m!=='GET'),['initialize','notifications/initialized','tools/list','tools/call','tools/call'])
  const probe=headers=>request(endpoint,{method:'POST',headers:{'content-type':'application/json',accept:'application/json, text/event-stream',...headers},body:JSON.stringify({jsonrpc:'2.0',id:10,method:'server/discover'})})
  assert.equal((await probe({authorization:'Bearer synthetic'})).status,400)
  assert.equal((await probe({origin:'https://example.invalid'})).status,403)
  const future=await probe({'mcp-protocol-version':'2026-07-28'})
  assert.equal(future.status,400)
  const unsupported=await probe({'mcp-protocol-version':transport.protocolVersion})
  assert.equal((await unsupported.json()).error.code,-32601)
  // A selected tile must recheck visibility, even immediately after look.
  assert.deepEqual(loads,[
   [origin+'/api/world','GET',false],
   [origin+'/api/world?view=snapshot','GET',false]
  ])
  t.diagnostic(JSON.stringify({version:transport.protocolVersion,server:client.getServerVersion(),calls}))
 }finally{await client.close()}
})
