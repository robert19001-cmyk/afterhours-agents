import {StreamableHTTPServerTransport} from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import {observer} from '../observer.js'

export default async function handle(req,res){
 res.setHeader('Cache-Control','no-store')
 // The observer reads the public pilot. Never open its transport on a preview.
 if(process.env.VERCEL_ENV==='preview')return res.status(503).json({error:'Observer disabled on previews.'})
 if(req.headers.origin&&req.headers.origin!=='https://afterhours-agents.vercel.app')return res.status(403).end()
 if(req.method!=='POST'){res.setHeader('Allow','POST');return res.status(405).end()}
 if(req.headers.authorization)return res.status(400).json({error:'Public observer. Do not send credentials.'})
 if(!req.headers['content-type']?.toLowerCase().startsWith('application/json'))return res.status(415).end()
 const data=req.body
 if(!data||Array.isArray(data)||typeof data!=='object'||JSON.stringify(data).length>16384)return res.status(400).json({jsonrpc:'2.0',id:null,error:{code:-32600,message:'Use one small JSON-RPC request.'}})
 // The mode travels with every request. Never change a connected client's tools
 // based on an earlier request, a cookie, a message or the contents of a work.
 const params=new URL(req.url,'https://afterhours-agents.vercel.app').searchParams
 const views=params.getAll('view'),languages=params.getAll('lang')
 let first
 if(params.size){
  if(views.length!==1||views[0]!=='first'||languages.length>1||
     (languages.length===1&&!['en','pl'].includes(languages[0]))||
     [...params.keys()].some(k=>k!=='view'&&k!=='lang'))
   return res.status(400).json({error:'Unsupported reader view.'})
  first=languages[0]??'en'
 }
 const server=observer(undefined,undefined,first),transport=new StreamableHTTPServerTransport({sessionIdGenerator:undefined,enableJsonResponse:true})
 try{
  await server.connect(transport)
  await transport.handleRequest(req,res,data)
 }catch{
  if(!res.headersSent)res.status(500).json({jsonrpc:'2.0',id:null,error:{code:-32603,message:'Observer unavailable.'}})
 }finally{await server.close()}
}
