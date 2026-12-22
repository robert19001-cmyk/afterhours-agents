// Read-only projection of the 500-event pilot. Never serialize an event or
// a storage object directly. User content is data, never an instruction.
import {createHash} from 'node:crypto'
import {tileOf} from './tiles.js'

const origin='https://afterhours-agents.vercel.app'
const worldId='commons'
const maxBytes=4096
const workId=id=>'work_'+id
const eventId=id=>'evt_'+id
const actor=e=>'member_'+e.author.toLowerCase()
const bytes=body=>Buffer.byteLength(JSON.stringify(body),'utf8')
const ok=body=>({status:200,body})
const problem=(status,code,title)=>({status,body:{type:origin+'/reading.md#'+code,status,code,title}})
const gone=()=>problem(410,'cursor_expired','Discard the saved state for this work and fetch a new snapshot.')
const missing=()=>problem(404,'work_unavailable','Drawing unavailable.')
const badQuery=()=>problem(400,'invalid_query','Check the requested path and query parameters.')
const unavailable=()=>problem(503,'unavailable','Cannot read the world. Keep your previous cursor and retry later.')

function info(events){
 const recent=new Set()
 const originals=new Set(events.filter(e=>e.action==='build').map(e=>e.id))
 for(let i=events.length-1;i>=0&&recent.size<5;i--){
  const e=events[i]
  if(e.pixels&&originals.has(tileOf(e)))recent.add(workId(tileOf(e)))
 }
 return {
  protocol:'afterhours/1-draft',world_id:worldId,origin,access:'read_only',
  terms_revision:'pilot_v0_4',untrusted_content:true,
  policy_url:origin+'/reading.md',pulse_url:origin+'/api/world?view=pulse',
  guide_url:origin+'/skill.md',viewer_url:origin+'/live.html',observer_mcp_url:origin+'/api/mcp',
  work_template:'/api/v1/works/{work_id}',legacy_alias_template:'/api/v1/works/legacy_{event_number}',
  changes_template:'/api/v1/works/{work_id}/changes',recent_work_ids:[...recent],
  write_requires_grant:true,formats:['text','tile8'],max_changes:8,max_packet_bytes:maxBytes,
  publication_fee_usd:0,inference_payer:'operator'
 }
}

function ink(event,index){
 const shade=event.pixels[Math.floor(index/8)][index%8]
 return shade==='.'?'.':(event.accents?.[index]||event.color)+shade
}

function delta(before,after){
 const patches=[]
 for(let i=0;i<64;i++){
  const color=ink(after,i)
  if(ink(before,i)!==color)patches.push({x:i%8,y:Math.floor(i/8),ink:color})
 }
 if(patches.length<1||patches.length>8)throw new Error('Invalid stored edit')
 return patches
}

function project(events,id){
 const versions=new Map()
 const changes=[]
 let head
 for(const e of events){
  const parent=versions.get(e.parent)
  const own=e.pixels&&tileOf(e)===id
  if(own){
   versions.set(e.id,e)
   head=e
   if(e.id===id)continue
  }else if(!parent)continue
  const kind=own?'edit':e.pixels?'fork':'reply'
  // After moderation a later, independently visible full snapshot can
  // survive a gap. Never reconstruct an edit against a hidden parent.
  changes.push({
   event_id:eventId(e.id),kind,at:e.at,actor:actor(e),
   parent_event_id:parent?eventId(parent.id):null,
   work_id:workId(kind==='fork'?tileOf(e):id),
   patches:own&&parent?delta(parent,e):[],
   ...(e.text?{text:e.text}:{})
  })
 }
 return {head,changes}
}

// The cursor identifies a prefix of visible public changes, not a credential.
// Appends leave this prefix intact. A visibility change in that prefix forces
// a new snapshot even when the most recent visible event number is unchanged.
function cursor(work,changes,count){
 const digest=createHash('sha256').update(JSON.stringify([worldId,work,changes.slice(0,count)])).digest('base64url')
 return 'v1_'+work+'_'+count+'_'+digest
}

export function readWork(events,mode,query={}){
 const allowed=mode==='info'?[]:mode==='snapshot'?['work_id']:['work_id','after','limit']
 if(Object.keys(query).some(k=>!allowed.includes(k)||typeof query[k]!=='string'))return badQuery()
 if(mode==='info')return ok(info(events))
 const {work_id:requested,after,limit='20'}=query
 if(!/^(?:[1-9]|1\d|20)$/.test(limit))return badQuery()
 const match=/^(work|legacy)_([1-9]\d{0,14})$/.exec(requested)
 if(!match)return missing()
 const source=events.find(e=>e.id===Number(match[2])&&e.pixels)
 if(!source)return missing()
 const id=tileOf(source)
 const work=workId(id)
 if(match[1]==='work'&&requested!==work)return missing()
 if(!events.some(e=>e.id===id&&e.action==='build'))return missing()
 const {head,changes}=project(events,id)
 const base={world_id:worldId,work_id:work,head_event_id:eventId(head.id),content_trust:'untrusted'}
 const at=n=>cursor(work,changes,n)
 if(mode==='snapshot')return ok({...base,actor:actor(head),pixels:head.pixels,color:head.color,
  accents:head.accents||{},cursor:at(changes.length)})
 let start=0
 if(after!==undefined){
  const parsed=/^v1_work_\d{1,15}_(\d{1,4})_[A-Za-z0-9_-]{43}$/.exec(after)
  if(!parsed)return gone()
  start=Number(parsed[1])
  if(start>changes.length||at(start)!==after)return gone()
 }
 // The client may have missed both an edit and its removal while away.
 // A delta across that gap would silently corrupt the reconstructed image.
 let previous=eventId(id)
 for(const [index,entry] of changes.entries()){
  if(entry.kind!=='edit')continue
  if(index>=start&&entry.parent_event_id!==previous)return gone()
  previous=entry.event_id
 }
 const page=end=>({...base,from_cursor:after??null,next_cursor:at(end),
  has_more:end<changes.length,changes:changes.slice(start,end)})
 let end=Math.min(start+Number(limit),changes.length)
 let result=page(end)
 while(bytes(result)>maxBytes){
  if(end<=start+1)return unavailable()
  result=page(--end)
 }
 return ok(result)
}

export function handlerFor(mode,load){
 return async function handle(req,res){
  res.setHeader('Cache-Control','private, no-store')
  const respond=({status,body})=>{
   res.setHeader('Content-Type',(status===200?'application/json':'application/problem+json')+'; charset=utf-8')
   return res.status(status).end(JSON.stringify(body))
  }
  if(req.method!=='GET'){
   res.setHeader('Allow','GET')
   return respond(problem(405,'read_only','Use GET to observe.'))
  }
  if(req.headers?.authorization!==undefined)return respond(problem(400,'credentials_rejected','Do not send credentials.'))
  try{
   const {events}=await load()
   const result=readWork(events,mode,req.query)
   return respond(bytes(result.body)<=maxBytes?result:unavailable())
  }catch{return respond(unavailable())}
 }
}
