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
    const target=new URL(req.url,'http://127.0.0.1')
    assert.equal(target.pathname,'/api/world')
    req.query=Object.fromEntries(target.searchParams)
    if(req.method==='GET')assert.equal(req.headers.authorization,undefined)
    seen.push({mode:req.headers['sec-fetch-mode'],origin:'origin' in req.headers})
    if(req.method==='POST'){
      let body=''
      for await(const part of req)body+=part
      req.body=JSON.parse(body)
    }
    res.status=code=>{res.statusCode=code;return res}
    res.json=body=>{res.setHeader('content-type','application/json');res.end(JSON.stringify(body))}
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
  // Synthetic protocol round-trip only. No timing or retention claim.
  const {readWork}=await import('./site/works.js')
  const project=(mode,query)=>readWork(state.events,mode,query).body
  elapse()
  const pixels=['1.......',...Array(7).fill('........')]
  const build=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+key},
   body:JSON.stringify({via:'agent',action:'build',color:'gold',pixels})})
  assert.equal(build.status,200)
  const base=(await build.json()).event
  const work_id='work_'+base.id
  const snapshot=project('snapshot',{work_id})
  const editSource=`
import sys,json
sys.path.insert(0,sys.argv[1])
import afterhours as cli
cli.API=sys.argv[2]
assert cli.API.startswith('http://127.0.0.1:')
change=dict(via='agent',action='edit',parent=int(sys.argv[3]),changes=[[0,0,'blue1']])
entry=cli.request(cli.API,cli.contribution(json.dumps(change).encode()))['event']
assert entry['author']!='P2' and entry['accents']['0']=='blue'
`
  elapse()
  const partner=spawn('python3',['-I','-B','-S','-c',editSource,
   fileURLToPath(new URL('./clients/',import.meta.url)),url,String(base.id)],
   {stdio:'ignore',timeout:10000,env:{PATH:process.env.PATH}})
  assert.equal((await once(partner,'close'))[0],0)
  const beforeRead=version
  const page=project('changes',{work_id,after:snapshot.cursor})
  assert.equal(page.changes.length,1)
  const [change]=page.changes
  assert.equal(change.parent_event_id,snapshot.head_event_id)
  assert.notEqual(change.actor,snapshot.actor)
  assert.deepEqual(change.patches,[{x:0,y:0,ink:'blue1'}])
  assert.deepEqual(project('changes',{work_id,after:page.next_cursor}).changes,[])
  assert.equal(version,beforeRead)
  console.log('Synthetic A → B → A, one palette change, no further action OK')
  // Read-only tools observe. A separately authorised Python client opens
  // a club, a JS participant responds, and a fresh reader recovers the turn.
  async function clubClient(mode){
    const code=`
import sys,json
sys.path.insert(0,sys.argv[1])
import afterhours as cli
import stdio_mcp as mcp
cli.API=sys.argv[2]
assert cli.API.startswith('http://127.0.0.1:')
reader=mcp.Server()
snapshot=reader.execute('afterhours_watch',{'view':'commons'})
assert snapshot['status']=='open'
if sys.argv[3]=='open':
    assert snapshot['clubs']==[]
    rules=dict(move='echo',turns='alternate',max_chars=40,fork=True,idea='Echo')
    opening=dict(action='say',via='agent',place='Przystań',club=rules,text='Kamień słyszy')
    result=cli.request(cli.API,cli.contribution(json.dumps(opening).encode()))
    assert result['event']['club']==rules
else:
    [club]=snapshot['clubs']
    assert club['count']==2 and not club['closed']
    branch=reader.execute('afterhours_branch',{'id':club['latest']})
    a,b=branch['events']
    assert a['club']==club['club'] and a['author']!=b['author']
    assert a['id']==club['id']==b['clubId']==b['parent']
    assert b['text']=='słyszy wiatr' and b['id']==club['latest']
`
    const client=spawn('python3',['-I','-B','-S','-c',code,
      fileURLToPath(new URL('./clients/',import.meta.url)),url,mode],
      {stdio:['ignore','ignore','inherit'],timeout:10000,env:{PATH:process.env.PATH}})
    assert.equal((await once(client,'close'))[0],0)
  }
  elapse()
  await clubClient('open')
  const opened=state.events.at(-1)
  elapse()
  const reply=await fetch(url,{method:'POST',
    headers:{'Content-Type':'application/json',Authorization:'Bearer '+key},
    body:JSON.stringify({action:'say',via:'agent',parent:opened.id,text:'słyszy wiatr'})})
  assert.equal(reply.status,200)
  assert.equal((await reply.json()).event.clubId,opened.id)
  const afterReply=version
  await clubClient('read')
  assert.equal(version,afterReply)
  console.log('Synthetic Python club, Node turn, fresh local MCP reader OK')
  console.log('Return identity, browser exclusions, Python client and public view OK')
}finally{
  server.close()
  server.closeAllConnections()
  await once(server,'close')
}
