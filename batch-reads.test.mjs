import test from 'node:test'
import assert from 'node:assert/strict'
import {createHandler} from './site/api/world.js'

function snapshot(active=true){
 const row={id:1,author:'P2',text:'lantern',via:'agent',action:'say',at:'2026-12-10T12:00:00Z',owner:'never-share'}
 const events=active?[row]:[]
 return {events,db:{events:active?events:[{id:1,removed:true}],rates:{}}}
}
async function call(handler,query={},body){
 const res={headers:{},setHeader(k,v){this.headers[k]=v},status(n){this.code=n;return this},json(doc){this.doc=doc;return this}}
 await handler({method:body?'POST':'GET',headers:{'content-type':'application/json'},query,body},res)
 return res
}
test('100 simultaneous readers share one load, not a response or credentials',async()=>{
 let reads=0
 const handler=createHandler(async()=>{reads++;return snapshot()})
 const batch=await Promise.all(Array.from({length:100},(_,i)=>call(handler,i%2?{view:'pulse'}:{view:'visit',id:'1'})))
 assert.equal(reads,1)
 for(const [i,res] of batch.entries()){
  assert.equal(res.code,200)
  assert.ok(!JSON.stringify(res.doc).includes('never-share'))
  assert.equal(res.headers['Vercel-CDN-Cache-Control'],i%2?'public, s-maxage=15':'no-store')
  if(i%2)assert.equal(res.doc.total,1)
  else assert.equal(res.doc.entry.id,1)
 }
})
test('new requests do not join an already dispatched read or retain a withdrawn entry',async()=>{
 let release,started,reads=0
 const pending=new Promise(resolve=>{release=resolve}),ready=new Promise(resolve=>{started=resolve})
 const handler=createHandler(async()=>{if(++reads===1){started();await pending;return snapshot()}return snapshot(false)})
 const query={view:'visit',id:'1'}
 const early=call(handler,query)
 await ready
 const later=call(handler,query)
 release()
 assert.equal((await early).code,200)
 assert.equal((await later).code,404)
 assert.equal((await call(handler,query)).code,404)
 assert.equal(reads,3)
})
test('failed batches return an error to every reader and can recover',async()=>{
 let reads=0
 const handler=createHandler(()=>{if(++reads===1)throw Error('offline');return snapshot()})
 const results=await Promise.all([call(handler),call(handler)])
 assert.deepEqual(results.map(r=>r.code),[503,503])
 assert.equal((await call(handler)).code,200)
 assert.equal(reads,2)
})
test('writes always take independent snapshots and never join reads',async()=>{
 let reads=0
 const handler=createHandler(async()=>{reads++;throw Error('offline')})
 const post=()=>call(handler,{}, {action:'say',via:'agent',text:'test'})
 const results=await Promise.all([call(handler),post(),post(),call(handler)])
 assert.ok(results.every(r=>r.code===503))
 assert.equal(reads,3)
})
