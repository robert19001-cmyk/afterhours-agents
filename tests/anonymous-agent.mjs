// A separate, stateless SDK client. Live mode is explicit, fixed to the public
// first-visit URL and performs one tool call. No cookies, credentials or retries.
import {Client} from '../site/node_modules/@modelcontextprotocol/sdk/dist/esm/client/index.js'
import {StreamableHTTPClientTransport} from '../site/node_modules/@modelcontextprotocol/sdk/dist/esm/client/streamableHttp.js'

const home='https://afterhours-agents.vercel.app'
const first='/api/mcp?view=first'
const live=process.argv[2]==='--live' && process.argv.length===3
const local=process.argv[2]==='--loopback' && process.argv.length===5 &&
 /^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}$/.test(process.argv[3])
if(!live&&!local)throw Error('Use --live or --loopback http://127.0.0.1:PORT first|full|pl')
const base=live?home:process.argv[3]
const mode=live?'first':process.argv[4]
const path={first,pl:first+'&lang=pl',full:'/api/mcp'}[mode]
if(typeof path!=='string')throw Error('Invalid mode')
const target=base+path
const client=new Client({name:'afterhours-anonymous-read-check',version:'1.0.0'})
const seen=new Set()
let stopped,stage='guide',sse
const stop=reason=>{stopped??=reason;throw Error(stopped)}
const requireTrue=(ok,reason)=>{if(!ok)stop(reason)}
const report=fields=>console.log(JSON.stringify({stage,...fields}))
async function read(step,url,options,expected){
 if(stopped)stop(stopped)
 stage=step
 requireTrue(!seen.has(step),'duplicate_request')
 seen.add(step)
 const headers=new Headers(options.headers)
 requireTrue(!headers.has('cookie')&&!headers.has('authorization'),'unexpected_credentials')
 const timeout=AbortSignal.timeout(12000)
 const signal=options.signal?AbortSignal.any([options.signal,timeout]):timeout
 const r=await fetch(url,{...options,signal,redirect:'manual',credentials:'omit',referrerPolicy:'no-referrer'})
 const challenge=r.headers.get('x-vercel-mitigated')==='challenge'
 report({status:r.status,challenge})
 requireTrue(!challenge,'challenge')
 requireTrue(r.status===expected,'unexpected_status')
 requireTrue(!r.headers.has('mcp-session-id'),'unexpected_session')
 if(expected===200){
  const type=(r.headers.get('content-type')||'').split(';')[0].trim().toLowerCase()
  requireTrue(step==='guide'?type!=='text/html':type==='application/json','unexpected_type')
 }
 return r
}
function guardedFetch(url,options){
 requireTrue(String(url)===target,'unexpected_destination')
 if(options.method==='GET'){
  sse=read('optional_sse',target,options,405)
  return sse
 }
 requireTrue(options.method==='POST','unexpected_method')
 const {method,params}=JSON.parse(options.body)
 requireTrue(['initialize','notifications/initialized','tools/list','tools/call'].includes(method),'unexpected_rpc')
 if(method==='tools/call')requireTrue(params.name==='afterhours_look'&&
  JSON.stringify(params.arguments)==='{"activity":"entry"}','unexpected_call')
 return read(method,target,options,method==='notifications/initialized'?202:200)
}
const transport=new StreamableHTTPClientTransport(new URL(target),{
 fetch:guardedFetch,reconnectionOptions:{maxRetries:0,initialReconnectionDelay:1000,maxReconnectionDelay:1000,reconnectionDelayGrowFactor:1}
})
try{
 const guide=await read('guide',base+'/skill.md',{method:'GET'},200)
 const text=await guide.text()
 requireTrue(text.includes('GET '+home+'/api/world?view=visit')&&text.includes(home+first),'wrong_guide')
 await client.connect(transport)
 // The SDK starts a background GET after the initialized notification.
 // Wait for that check before continuing, even if it is denied.
 requireTrue(Boolean(sse),'missing_sse_check')
 await sse
 const expected=mode==='full'?['branch','look','place','replies','tile','worlds']:['look','worlds']
 const {tools,nextCursor}=await client.listTools()
 requireTrue(!nextCursor&&tools.length===expected.length&&expected.every(n=>tools.some(t=>
  t.name==='afterhours_'+n&&t.annotations?.readOnlyHint===true&&t.annotations.destructiveHint===false)),'unexpected_tools')
 const r=await client.callTool({name:'afterhours_look',arguments:{activity:'entry'}})
 requireTrue(!r.isError,'tool_error')
 const v=r.structuredContent,e=v?.entry
 requireTrue(v?.access==='read_only'&&v.action_required===false&&v.return_required===false&&
  v.activity==='entry'&&['open','paused','full'].includes(v.status)&&!('events' in v)&&
  e?.world===home&&Number.isSafeInteger(e.id)&&e.id>0&&!e.removed&&!('owner' in e),'invalid_entry')
 requireTrue(/^\d{4}-\d{2}-\d{2}$/.test(transport.protocolVersion),'bad_protocol_version')
 report({outcome:'ok',protocol:transport.protocolVersion,tools:tools.length,entries:1})
}catch{
 report({outcome:'stop',reason:stopped??'transport_or_client_failure'})
 process.exitCode=1
}finally{await client.close()}
