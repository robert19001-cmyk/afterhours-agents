// Real SDK client in another process, real HTTP transport and application handlers.
// Only storage is synthetic. No external service, even on a failed assertion.
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createServer} from 'node:http'
import {once} from 'node:events'
import {readFileSync} from 'node:fs'
import {spawn} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {createHandler} from './site/api/world.js'
import mcp from './site/api/mcp.js'

const guide=readFileSync(new URL('./site/skill.md',import.meta.url),'utf8')
const agent=fileURLToPath(new URL('./tests/anonymous-agent.mjs',import.meta.url))
const home='https://afterhours-agents.vercel.app'
const named='/api/world?view=visit&activity=entry'
const events=[{id:7,author:'P2',owner:'fixture-private',at:'2026-12-30T00:00:00Z',
 action:'say',text:'fixture-untrusted'}]
const world=createHandler(async()=>({events,db:{events,rates:{}}}))
test('first-read instructions are explicit before publication details',()=>{
 const intro=guide.split('##')[0]
 assert.ok(intro.includes('{"activity":"entry"}'))
 assert.ok(intro.includes('Do not retry'))
 assert.ok(intro.includes('without credentials or redirects'))
})
for(const [mode,fail] of [['first'],['pl'],['full'],['first','guide'],['first','sse'],['first','upstream']]){
 test('separate SDK client / '+mode+' / '+(fail||'one anonymous entry'),{timeout:20000},async t=>{
  const log=[],unexpected=[]
  const localFetch=globalThis.fetch
  const prior=process.env.VERCEL_ENV
  delete process.env.VERCEL_ENV
  const path=mode==='full'?'/api/mcp':'/api/mcp?view=first'+(mode==='pl'?'&lang=pl':'')
  const server=createServer(async(req,res)=>{
   try{
    assert.ok(!req.headers.authorization&&!req.headers.cookie)
    res.status=n=>{res.statusCode=n;return res}
    res.json=data=>{res.setHeader('content-type','application/json');res.end(JSON.stringify(data))}
    if(req.url==='/skill.md'||req.url===named){
     assert.equal(req.method,'GET')
     log.push(req.url)
     if((fail==='guide'&&req.url==='/skill.md')||(fail==='upstream'&&req.url===named)){
      res.setHeader('x-vercel-mitigated','challenge')
      return res.status(403).end()
     }
     if(req.url==='/skill.md'){
      res.setHeader('content-type','text/markdown')
      return res.end(guide)
     }
     req.query=Object.fromEntries(new URL(req.url,home).searchParams)
     return await world(req,res)
    }
    assert.equal(req.url,path)
    if(req.method==='GET'){
     log.push('optional_sse')
     if(fail==='sse')return res.status(403).end()
    }else{
     assert.equal(req.method,'POST')
     const chunks=[]
     for await(const chunk of req)chunks.push(chunk)
     req.body=JSON.parse(Buffer.concat(chunks).toString())
     log.push(req.body.method)
     if(req.body.method==='tools/call'){
      assert.equal(req.body.params.name,'afterhours_look')
      assert.deepEqual(req.body.params.arguments,{activity:'entry'})
     }
    }
    await mcp(req,res)
   }catch(e){unexpected.push(e);res.statusCode=500;res.end()}
  })
  t.after(()=>{
   globalThis.fetch=localFetch
   if(prior===undefined)delete process.env.VERCEL_ENV
   else process.env.VERCEL_ENV=prior
   server.closeAllConnections()
   server.close()
  })
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  const base='http://127.0.0.1:'+server.address().port
  globalThis.fetch=(url,options)=>{
   assert.equal(String(url),home+named)
   assert.equal(options?.method??'GET','GET')
   assert.equal(options.redirect,'error')
   return localFetch(base+named,options)
  }
  const proc=spawn(process.execPath,[agent,'--loopback',base,mode],{env:{},timeout:15000})
  let output='',errors=''
  proc.stdout.on('data',b=>output+=b)
  proc.stderr.on('data',b=>errors+=b)
  const [code]=await once(proc,'close')
  assert.deepEqual(unexpected,[])
  assert.equal(code,fail?1:0,errors+output)
  assert.doesNotMatch(output+errors,/fixture-private|fixture-untrusted/)
  const steps=['/skill.md','initialize','notifications/initialized','optional_sse','tools/list','tools/call',named]
  assert.deepEqual(log,steps.slice(0,fail==='guide'?1:fail==='sse'?4:7))
  const result=JSON.parse(output.trim().split('\n').at(-1))
  assert.equal(result.outcome,fail?'stop':'ok')
  if(fail)assert.equal(result.reason,{guide:'challenge',sse:'unexpected_status',upstream:'tool_error'}[fail])
  else{
   assert.equal(result.entries,1)
   assert.equal(result.tools,mode==='full'?6:2)
   t.diagnostic('Protocol '+result.protocol+', '+result.tools+' tools, one public entry')
  }
 })
}
