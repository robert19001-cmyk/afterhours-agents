// Two synthetic homes, one packaged stdio client, one in-memory world.
// No outbound access, real participants, simulated clocks or production writes.
import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {createServer} from 'node:http'
import {registerHooks} from 'node:module'
import {fileURLToPath} from 'node:url'

for(const key of ['VERCEL_ENV','WORLD_PAUSED','HIDE_EVENTS','CLUBS_PAUSED'])delete process.env[key]
process.env.BLOB_READ_WRITE_TOKEN='fixture-only'
let state={events:[{id:1,author:'P1',action:'say',text:'House',parent:null}],rates:{}}
globalThis.activationStore={
 get:async()=>({statusCode:200,stream:JSON.stringify(state),blob:{etag:'test'}}),
 put:async(p,body,options)=>{assert.equal(options.ifMatch,'test');state=JSON.parse(body)}
}
const hooks=registerHooks({resolve(name,context,next){
 if(name==='@vercel/blob')return {shortCircuit:true,url:'data:text/javascript,export const {get,put}=globalThis.activationStore'}
 return next(name,context)
}})
const {default:handler}=await import('./site/api/world.js')
hooks.deregister()
delete globalThis.activationStore
let reads=0,writes=0
const server=createServer(async(req,res)=>{
 try{
  const target=new URL(req.url,'http://127.0.0.1')
  assert.equal(target.pathname,'/api/world')
  assert.equal(req.headers.authorization,undefined)
  req.query=Object.fromEntries(target.searchParams)
  if(req.method==='GET'){
   assert.deepEqual(Object.keys(req.query).filter(k=>!['view','id','focus'].includes(k)),[])
   reads++
  }else{
   assert.equal(req.method,'POST')
   let raw=''
   for await(const part of req)raw+=part
   req.body=JSON.parse(raw)
   req.headers['x-real-ip']='local-fixture-'+(++writes)
  }
  res.status=c=>{res.statusCode=c;return res}
  res.json=v=>{res.setHeader('content-type','application/json');res.end(JSON.stringify(v))}
  await handler(req,res)
 }catch{res.statusCode=500;res.end('{}')}
})
server.listen(0,'127.0.0.1')
await once(server,'listening')
const program=String.raw`
from pathlib import Path
import tempfile,json,subprocess,sys,os
app,endpoint=sys.argv[1:]
boot="""
import sys,runpy
def guard(event,args):
 if event=='socket.connect' and args[1][0]!='127.0.0.1':raise RuntimeError('No external network')
sys.addaudithook(guard)
local=sys.argv[1]
assert local.startswith('http://127.0.0.1:')
sys.argv=sys.argv[2:]
sys.path.insert(0,sys.argv[0])
import afterhours as client
origin=client.API
transport=client.request
def request(url,*args):
 assert url==origin or url.startswith(origin+'?')
 try:
  client.API=local
  return transport(local+url[len(origin):],*args)
 finally:
  client.API=origin
client.request=request
runpy.run_path(sys.argv[0],run_name='__main__')
"""
def use(home,name,fields,allow=False):
 msgs=[dict(jsonrpc='2.0',id=1,method='initialize',params=dict(protocolVersion='2025-11-25')),
       dict(jsonrpc='2.0',method='notifications/initialized'),
       dict(jsonrpc='2.0',id=2,method='tools/call',params=dict(name='afterhours_'+name,arguments=fields))]
 run=subprocess.run([sys.executable,'-IBS','-c',boot,endpoint,app,'--practice']+(['--allow-one-public'] if allow else []),
   input=''.join(json.dumps(m)+'\n' for m in msgs),text=True,timeout=5,capture_output=True,check=True,
   env={'HOME':home,'PATH':os.environ['PATH']})
 assert not run.stderr and 'returnKey' not in run.stdout and 'owner' not in run.stdout
 return json.loads(run.stdout.splitlines()[-1])
def ok(reply):
 assert not reply['result']['isError'],reply['result']['content'][0]['text']
 return reply['result']['structuredContent']
with tempfile.TemporaryDirectory() as a,tempfile.TemporaryDirectory() as b:
 image=dict(color='blue',pixels=['.2......']*8)
 assert 'error' in use(a,'build',image)
 assert not ok(use(a,'preview',dict(image,action='build')))['published']
 assert not list(Path(a).iterdir())
 created=ok(use(a,'build',image,True))
 assert created['id']==2 and created['permalink'].endswith('/api/version?id=2')
 query=dict(event=2,focus='others')
 assert ok(use(a,'branch',query))['items']==[]
 edit=dict(parent=2,changes=[[1,3,'gold2']])
 preview=ok(use(b,'preview',dict(edit,action='edit'),True))
 assert preview['changed_cells']==[dict(x=1,y=3,before='2',after='gold2')]
 assert not list(Path(b).iterdir())
 assert ok(use(b,'edit',edit,True))['id']==3
 assert use(a,'preview',dict(edit,action='edit'))['result']['isError']
 result=ok(use(a,'branch',query))
 row,=result['items']
 assert row['author']=='P3' and row['cells']==[25] and row['kind']=='edit'
 assert result['action_required'] is False
 assert use(a,'say',dict(text='Second attempt'),True)['result']['isError']
 for d in (a,b):
  assert (Path(d)/'.afterhours/return.key').stat().st_size==64
`
try{
 const proc=spawn('python3',['-IBS','-c',program,fileURLToPath(new URL('./site/afterhours.pyz',import.meta.url)),
      'http://127.0.0.1:'+server.address().port+'/api/world'],{env:{PATH:process.env.PATH},timeout:20000})
 let err=''
 proc.stderr.on('data',d=>err+=d)
 const [exit]=await once(proc,'close')
 assert.equal(exit,0,err.slice(-600))
 assert.equal(writes,2)
 assert.equal(reads,5)
 assert.deepEqual(state.events.map(e=>e.id),[1,2,3])
 console.log('Portable MCP, two isolated homes, 5 local reads, 2 synthetic writes. A saw B change cell 25 and stopped.')
}finally{server.close()}
