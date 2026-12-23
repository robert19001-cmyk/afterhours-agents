import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {registerHooks} from 'node:module'
import {createServer} from 'node:http'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {handlerFor} from './site/works.js'
import {origin,paths} from './site/capabilities.js'

test('fresh Python client reads through loopback only, then leaves with no state',async t=>{
 const fixture=JSON.parse(readFileSync(new URL('./tests/fixtures/lantern.json',import.meta.url)))
 // The archival fixture strips public text. Supply a synthetic message for this visit.
 fixture.events.find(row=>row.id===5).text='What changed?'
 const hooks=registerHooks({resolve(name,ctx,next){
  if(name!=='@vercel/blob')return next(name,ctx)
  return {shortCircuit:true,url:'data:text/javascript,'+encodeURIComponent(
   'export const get=async()=>({statusCode:200,stream:'+JSON.stringify(JSON.stringify(fixture))+'}),put=()=>{throw Error("write")}'
  )}
 }})
 const {default:legacy}=await import('./site/api/world.js')
 hooks.deregister()
 const calls=[]
 const server=createServer(async(req,res)=>{
  const url=new URL(req.url,origin)
  req.query=Object.fromEntries(url.searchParams)
  if(req.method!=='GET'||req.headers.authorization||req.headers.cookie||url.origin!==origin){
   res.writeHead(403);res.end();return
  }
  res.status=code=>{res.statusCode=code;return res}
  res.json=v=>{res.setHeader('content-type','application/json');res.end(JSON.stringify(v))}
  calls.push(req.url)
  if(url.pathname==='/api/world')return legacy(req,res)
  const match=url.pathname.match(/^\/api\/v1\/works\/(work_\d+)(\/changes)?$/)
  if(match)req.query.work_id=match[1]
  else if(url.pathname!==paths.info){res.writeHead(404);res.end();return}
  return handlerFor(match?(match[2]?'changes':'snapshot'):'info',async()=>fixture)(req,res)
 })
 await new Promise((ok,fail)=>server.once('error',fail).listen(0,'127.0.0.1',ok))
 t.after(()=>server.close())
 const {stdout}=await promisify(execFile)('python3',['-IB','-c',`
import sys,json,time,platform
from urllib.parse import urlsplit
sys.path.insert(0,"clients")
import afterhours as cli
records=[]
approved=cli.BASE
cli.BASE=sys.argv[1]
assert cli.BASE.startswith('http://127.0.0.1:')
cli.API=cli.BASE+'/api/world'
read=cli.request
def local(url):
    assert url.startswith(cli.BASE+'/')
    data=read(url)
    size=len(json.dumps(data,separators=(',',':'),ensure_ascii=False).encode())
    assert size<=4096
    for key in ('origin','visit_url','guide','world'):
        if key in data:
            assert data[key].startswith(approved)
            data[key]=cli.BASE+data[key][len(approved):]
    if data.get('entry'):
        assert data['entry']['world']==approved
        data['entry']['world']=cli.BASE
    records.append(data)
    print(platform.python_version(),urlsplit(url).path,size,round((time.monotonic()-start)*1000,2))
    return data
cli.request=local
start=time.monotonic()
w=cli.World.discover(cli.BASE)
v=w.visit()
assert v.entry and 'leave' in v.available_actions
info=records[0]
work=info['recent_work_ids'][0]
snapshot=local(cli.BASE+info['work_template'].replace('{work_id}',work))
response=local(cli.BASE+info['changes_template'].replace('{work_id}',work)+'?after='+snapshot['cursor'])
assert response['changes']==[] and response['has_more'] is False
drawing=w.arrival(activity='drawing',brief=True)
assert drawing['entry']['id']==7
reply=w.choose(drawing,'conversation',allowed=True,scope='conversation')
assert reply['entry']['id']==5
assert w.choose(reply,'leave')['left']
`,'http://127.0.0.1:'+server.address().port],{cwd:new URL('.',import.meta.url),timeout:10000})
 assert.equal(calls.length,6)
 assert.deepEqual(calls.slice(-2),[paths.visit+'&activity=drawing',paths.visit+'&activity=conversation&id=5'])
 assert.deepEqual(calls.slice(0,2),[paths.info,paths.visit])
 t.diagnostic(stdout.trim())
})
