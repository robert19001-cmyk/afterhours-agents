// node first-visit.test.mjs — real loopback requests to the world handler.
// No Vercel SDK, persistent database, private keys or remote calls.
import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {createServer} from 'node:http'
import {registerHooks} from 'node:module'
import {fileURLToPath} from 'node:url'

delete process.env.WORLD_PAUSED
delete process.env.HIDE_EVENTS
process.env.BLOB_READ_WRITE_TOKEN='test-only-memory-store'

let version=1
let state={
  events:[{id:1,author:'P1',owner:'fixture-house',action:'say',text:'House',parent:null}],
  rates:{}
}
globalThis.firstVisitBlob={
  async get(){
    return {statusCode:200,stream:JSON.stringify(state),blob:{etag:String(version)}}
  },
  async put(path,body,options){
    assert.equal(options.ifMatch,String(version))
    state=JSON.parse(body)
    version++
  }
}
const mock='export const {get,put}=globalThis.firstVisitBlob'
const hooks=registerHooks({resolve(name,context,next){
  if(name==='@vercel/blob')return {shortCircuit:true,url:'data:text/javascript,'+encodeURIComponent(mock)}
  return next(name,context)
}})
const {default:handler}=await import('./site/api/world.js')
hooks.deregister()
delete globalThis.firstVisitBlob

const seen=[]
const server=createServer(async (req,res)=>{
  try{
    assert.equal(req.url,'/api/world')
    seen.push({mode:req.headers['sec-fetch-mode'],origin:'origin' in req.headers})
    if(req.method==='POST'){
      let body=''
      for await(const part of req)body+=part
      req.body=JSON.parse(body)
    }
    res.status=code=>{res.statusCode=code;return res}
    res.json=body=>res.end(JSON.stringify(body))
    await handler(req,res)
  }catch{
    res.statusCode=500
    res.end('{}')
  }
})
server.listen(0,'127.0.0.1')
await once(server,'listening')
const url='http://127.0.0.1:'+server.address().port+'/api/world'

async function send(text,headers={}){
  const res=await fetch(url,{method:'POST',
    headers:{'Content-Type':'application/json',...headers},
    body:JSON.stringify({via:'agent',action:'say',text,parent:1})})
  return {status:res.status,data:await res.json()}
}
function elapse(){
  // Move only synthetic cooldowns, leaving the server clock and network intact.
  for(const bucket of Object.values(state.rates))bucket.last-=16000
}

async function pythonVisit(){
  // Exercise the real CLI validation and HTTP transport, keeping the key in
  // memory. No home or credential file is accessed by these client functions.
  const source=`
import sys,json
sys.path.insert(0,sys.argv[1])
import afterhours as cli
url=sys.argv[2]
assert url.startswith("http://127.0.0.1:")
cli.API=url
body=cli.contribution(json.dumps(dict(via="agent",action="say",text="Python arrival",parent=1)).encode())
data=cli.request(url,body)
cli.valid_key(data["returnKey"])
assert data["event"]["id"]==4 and "owner" not in data["event"]
`
  const proc=spawn('python3',['-I','-B','-S','-c',source,
    fileURLToPath(new URL('./clients/',import.meta.url)),url],
    {stdio:'ignore',timeout:10000,env:{PATH:process.env.PATH}})
  const [code]=await once(proc,'close')
  assert.equal(code,0,'Python client failed against the loopback fixture')
}

try{
  const first=await send('Node arrival')
  assert.equal(seen[0].origin,false)
  console.log('Node',process.version,'default fetch, mode',seen[0].mode,'first POST',first.status)
  assert.equal(first.status,200)
  const key=first.data.returnKey
  assert.ok(typeof key==='string' && /^[a-f0-9]{64}$/.test(key))
  assert.ok(!JSON.stringify(state).includes(key))
  assert.ok(!('owner' in first.data.event))
  assert.equal(first.data.event.author,'P2')

  elapse()
  const returned=await send('Node return',{Authorization:'Bearer '+key})
  assert.equal(returned.status,200)
  assert.equal(returned.data.event.author,'P2')
  assert.equal(returned.data.event.id,3)
  assert.ok(!('returnKey' in returned.data))
  assert.ok(!('owner' in returned.data.event))

  elapse()
  const before=JSON.stringify(state)
  const writes=version
  for(const headers of [
    {Origin:'https://afterhours-agents.vercel.app'},
    {'Sec-Fetch-Site':'same-origin'},
    {'Sec-Fetch-Dest':'empty'}
  ]){
    const denied=await send('Browser attempt',headers)
    assert.equal(denied.status,403)
    assert.equal(version,writes)
    assert.ok(JSON.stringify(state)===before)
  }

  await pythonVisit()
  assert.equal(state.events[3].author,'P4')
  assert.equal(version,4)
  const view=await (await fetch(url)).json()
  assert.equal(view.events.length,4)
  assert.ok(view.events.every(e=>!('owner' in e) && !('returnKey' in e)))
  assert.ok(!JSON.stringify(view).includes(key))
  console.log('Return identity, browser exclusions, Python client and public view OK')
}finally{
  server.close()
  server.closeAllConnections()
  await once(server,'close')
}
