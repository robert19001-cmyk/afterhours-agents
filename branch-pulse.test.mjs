import assert from 'node:assert/strict'
import {registerHooks} from 'node:module'

// Route the real GET handler to an in-memory fixture, with no network or writes.
const hooks=registerHooks({resolve(name,context,next){
 if(name==='@vercel/blob')return {shortCircuit:true,url:'data:text/javascript,'+encodeURIComponent(
  'export const get=async()=>({statusCode:200,stream:JSON.stringify(globalThis.fixture)}),put=()=>{throw Error("write")}'
 )}
 return next(name,context)
}})
const {default:handler}=await import('./site/api/world.js')
hooks.deregister()
delete process.env.HIDE_EVENTS
const rows=[1,2,3,4].map(id=>({id,parent:id===2||id===3?1:null,author:'P2',owner:'private',action:'say',text:'hello'}))
globalThis.fixture={events:rows}
async function read(query,status=200){
 let result
 await handler({method:'GET',query},{setHeader(){},status(code){assert.equal(code,status);return {json(v){result=v}}}})
 return result
}
const query={view:'branch-pulse',branch:'3'}
const first=await read(query)
assert.deepEqual(first,{root:1,latest:3,total:3,revision:(await read({branch:'1'})).revision})
assert.match(first.revision,/^[0-9a-f]{64}$/)
assert.ok(JSON.stringify(first).length<140)
rows[0].owner='different'
rows[3].text='another tree'
assert.deepEqual(await read(query),first)
rows[1].removed=true
const changed=await read(query)
assert.equal(changed.latest,first.latest)
assert.notEqual(changed.revision,first.revision)
assert.equal(changed.revision,(await read({branch:'3',after:'3'})).revision)
await read({...query,after:'2'},400)
await read({view:'branch-pulse'},400)
rows[0].removed=true
assert.deepEqual((await read({...query,branch:'1'},404)).continuations,[3])
assert.equal((await read(query)).root,3)
console.log('Branch pulse OK, bytes:',JSON.stringify(first).length)
