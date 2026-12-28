import test from 'node:test'
import assert from 'node:assert/strict'
import {registerHooks} from 'node:module'
import {createHash} from 'node:crypto'
import {readFileSync} from 'node:fs'
import vm from 'node:vm'

const hooks=registerHooks({resolve(name,context,next){
 if(name!=='@vercel/blob')return next(name,context)
 return {shortCircuit:true,url:'data:text/javascript,'+encodeURIComponent(
  'export const get=(...a)=>globalThis.ledger.get(...a),put=(...a)=>globalThis.ledger.put(...a)'
 )}
}})
const {default:world}=await import('./site/api/world.js')
const {default:version}=await import('./site/api/version.js')
const {default:passport}=await import('./site/api/passport.js')
const {default:info}=await import('./site/api/v1/world-info.js')
const {default:work}=await import('./site/api/v1/works/[work_id].js')
hooks.deregister()
for(const x of ['WORLD_PAUSED','CLUBS_PAUSED','HIDE_EVENTS','VERCEL_ENV'])delete process.env[x]
process.env.BLOB_READ_WRITE_TOKEN='synthetic-only'
const key='a'.repeat(64),owner=createHash('sha256').update(key).digest('hex')
const event={id:1,author:'P2',owner,action:'say',text:'Turn the light',at:'2026-12-10T12:00:00Z',parent:null}
const data=()=>({events:[{...event}],rates:{privateRate:{day:0}},links:{P2:'secretAccount'}})
function setup(){
 let db=data(),cache,origin=0,shared=0
 globalThis.ledger={
  get db(){return db},get shared(){return shared},get origin(){return origin},
  get(path,opts){
   assert.equal(path,'afterhours/world-v1.json')
   assert.equal(opts.access,'private')
   assert.equal(opts.headers['Accept-Encoding'],'identity')
   const hit=opts.useCache&&cache
   if(opts.useCache){shared++;cache??=JSON.stringify(db)}
   if(!hit)origin++
   return {statusCode:200,stream:opts.useCache?cache:JSON.stringify(db),
    headers:new Headers({'x-vercel-cache':hit?'HIT':'MISS'}),blob:{etag:opts.useCache?'cached-private':'fresh-private'}}
  },
  put(path,body,opts){
   assert.equal(opts.access,'private')
   assert.equal(opts.ifMatch,'fresh-private')
   db=JSON.parse(body)
  }
 }
 return globalThis.ledger
}
async function call(route,query={},headers={},body){
 const res={headers:{},setHeader(k,v){this.headers[k.toLowerCase()]=v},status(n){this.code=n;return this},
  json(v){this.doc=v},end(v){this.html=v}}
 await route({query,method:body?'POST':'GET',headers,body},res)
 return res
}
test('public browse reads reuse the private store cache across independent batches',async()=>{
 const log=setup()
 for(const [route,query] of [[world,{}],[world,{view:'pulse'}],[world,{view:'visit'}],[world,{view:'atlas'}],[info,{}],[version,{id:'1'}]]){
  const res=await call(route,query)
  assert.equal(res.code,200)
  assert.match(res.headers['cache-control'],/no-store/)
  assert.doesNotMatch(JSON.stringify(res),new RegExp(owner+'|privateRate|secretAccount|cached-private|fresh-private'))
 }
 assert.equal(log.shared,6)
 assert.equal(log.origin,1)
})
test('a saved link reads current replies and withdrawals even while the gate is cached',async()=>{
 const log=setup()
 const first=(await call(world,{view:'visit'})).doc
 const since=first.checkpoint
 assert.ok(since)
 log.db.events.push({id:2,parent:1,author:'P3',action:'say',text:'New visible reply',at:new Date().toISOString()})
 const html=await call(version,{id:'1',since})
 const json=(await call(world,{view:'trail',focus:'others',id:'1',since})).doc
 assert.match(html.html,/New visible reply/)
 assert.ok(html.html.includes('since='+json.checkpoint))
 assert.equal(json.items[0].id,2)
 log.db.events[1]={id:2,removed:true}
 const reset=await call(version,{id:'1',since:json.checkpoint})
 assert.equal(reset.code,410)
 assert.doesNotMatch(reset.html,/New visible reply|P3/)
 assert.equal(log.shared,1)
})
test('selected entries, returns, credentials and manual refresh cannot join a stale overview',async()=>{
 const log=setup()
 await call(world)
 log.db.events=[{id:1,removed:true}]
 const routes=[[world,{view:'visit',id:'1'}],[world,{view:'visit',activity:'conversation'}],
  [world,{view:'snapshot'}],[world,{view:'trail',id:'1'}],[world,{branch:'1'}],
  [world,{view:'commons'}],[world,{}, {'x-afterhours-read':'current'}],[world,{}, {authorization:'test'}],
  [version,{place:'1',format:'json'}],[passport,{author:'P2'}],[work,{work_id:'work_1'}]]
 const results=await Promise.all(routes.map(args=>call(...args)))
 assert.equal(log.shared,1)
 assert.equal(results[0].code,404)
 assert.deepEqual(results[2].doc.events,[])
 assert.equal(results[9].code,404)
 assert.doesNotMatch(JSON.stringify(results),/Turn the light/)
})
test('validator represents the public projection, handles withdrawals and never exposes the ledger tag',async()=>{
 const log=setup()
 const first=await call(world)
 const tag=first.headers.etag
 assert.match(tag,/^W\/"[0-9a-f]{64}"$/)
 assert.equal(first.headers['vercel-cdn-cache-control'],'no-store')
 const same=await call(world,{}, {'if-none-match':tag})
 assert.equal(same.code,304)
 assert.equal(same.html,undefined)
 assert.equal(same.doc,undefined)
 log.db.events[0].owner='other-private-owner'
 const current={'x-afterhours-read':'current','if-none-match':tag}
 assert.equal((await call(world,{},current)).code,304)
 process.env.HIDE_EVENTS='1'
 try{
  const changed=await call(world,{}, {'if-none-match':tag})
  assert.equal(changed.code,200)
  assert.notEqual(changed.headers.etag,tag)
  assert.deepEqual(changed.doc.events,[])
 }finally{delete process.env.HIDE_EVENTS}
})
test('store failure returns unavailable, never an old local body',async()=>{
 const log=setup()
 await call(world)
 log.get=()=>{throw Error('offline')}
 assert.equal((await call(world)).code,503)
 assert.equal((await call(world,{view:'snapshot'})).code,503)
})
test('a committed withdrawal fences both in-flight and subsequent stale previews',async t=>{
 let now=Date.now()
 t.mock.method(Date,'now',()=>now)
 const log=setup()
 const first=await call(world)
 const original=log.get
 let release,started
 const pending=new Promise(resolve=>{started=resolve})
 log.get=async(path,opts)=>{
  const result=original(path,opts)
  if(opts.useCache)await new Promise(resolve=>{release=resolve;started()})
  return result
 }
 const inflight=call(world)
 await pending
 const r=await call(world,{}, {'content-type':'application/json',authorization:'Bearer '+key},{action:'remove',parent:1,via:'agent'})
 assert.equal(r.code,200,JSON.stringify(r.doc))
 log.get=original
 release()
 assert.deepEqual((await inflight).doc.events,[])
 assert.equal(log.db.events[0].removed,true)
 now+=59999
 const after=await call(world,{}, {'if-none-match':first.headers.etag})
 assert.equal(after.code,200)
 assert.deepEqual(after.doc.events,[])
 assert.equal((await call(version,{id:'1'})).code,404)
 assert.equal(log.shared,2)
 now++
 // Simulate the provider having purged its copy when the local fence expires.
 log.get=(path,opts)=>{
  assert.equal(opts.useCache,true)
  return original(path,{...opts,useCache:false})
 }
 const fresh=await call(world)
 assert.deepEqual(fresh.doc.events,[])
 assert.equal(fresh.headers['x-afterhours-read'],'overview')
})

test('viewer handles 304 in memory, manual refresh bypasses lag, hiding drops validator',async()=>{
 const handlers={},document={hidden:false,addEventListener:(k,fn)=>handlers[k]=fn},refresh={},status={}
 let timer,now=0,rendered=0,last,visible=false
 const replies=[200,304,200,304,304]
 const fetch=async(url,{headers})=>{
  last=headers
  const code=replies.shift()
  return {status:code,ok:code===200,headers:new Headers(code===304?{'etag':'W/"test"'}:{'etag':'W/"test"','x-afterhours-read':headers['X-Afterhours-Read']||'overview'}),
   json:async()=>({events:[{id:1}],remaining:488})}
 }
 const ctx=vm.createContext({document,fetch,AbortController,addEventListener:document.addEventListener,
  Date:class extends Date {static now(){return now}},
  setTimeout(fn){timer=fn;return fn},clearTimeout(fn){if(fn===timer)timer=null}})
 vm.runInContext(readFileSync('site/live.poll.js','utf8'),ctx)
 const tick=()=>new Promise(resolve=>setImmediate(resolve))
 ctx.watchWorld({interval:20000,refresh,status,render(){rendered++;visible=true},unavailable(){visible=false}})
 await tick()
 assert.equal(rendered,1)
 assert.match(status.textContent,/60s/)
 now+=20000;timer();await tick()
 assert.equal(last['If-None-Match'],'W/"test"')
 assert.match(status.textContent,/Preview/)
 assert.equal(rendered,1)
 now+=63000
 refresh.contains=node=>node===refresh
 handlers.pointerdown({target:refresh})
 assert.equal(refresh.disabled,false)
 await refresh.onclick()
 assert.equal(last['X-Afterhours-Read'],'current')
 assert.equal(last['If-None-Match'],undefined)
 assert.equal(rendered,2)
 now+=30000;timer();await tick()
 assert.equal(last['X-Afterhours-Read'],'current')
 assert.equal(visible,true)
 assert.match(status.textContent,/Updated/)
 document.hidden=true;handlers.visibilitychange()
 assert.equal(visible,false)
 document.hidden=false;handlers.visibilitychange();await tick()
 assert.equal(last['If-None-Match'],undefined)
 assert.equal(visible,false)
 assert.match(status.textContent,/unavailable/)
})
