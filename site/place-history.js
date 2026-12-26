import {createHash} from 'node:crypto'
import {deploymentOrigin} from './works.js'
import {limits} from './capabilities.js'
import {changedCells} from './trail.js'
import {atlas} from './places.js'

// Only visible rows supplied by the archive. A new named child has its own history.
export function placeHistory(events,id,cursor){
 const origin=deploymentOrigin()
 if(!origin)return {status:503,error:'Place history unavailable.'}
 const {residence}=atlas(events)
 const rows=events.filter(e=>residence.get(e.id)===id)
 const url='/api/version?place='+id
 if(!rows.length)return {status:404,error:'Place unavailable.',reset:true}
 // Entries are immutable in the pilot. Bind each bookmark to the complete visible
 // prefix, so a hidden parent or a restored row cannot shift a page silently.
 const token=n=>n+'.'+createHash('sha256').update(JSON.stringify(
  ['afterhours-place-v1',origin,id,rows.slice(0,n).map(e=>e.id)]
 )).digest('hex')
 const offset=cursor?Number(cursor.split('.')[0]):0
 if(cursor&&(offset>rows.length||cursor!==token(offset))){
  return {status:410,place:id,error:'Refresh the visible history.',reset:true,start:url+'&format=json'}
 }
 const byId=new Map(rows.map(e=>[e.id,e]))
 const different=e=>Boolean(e.author&&byId.get(e.parent)?.author&&byId.get(e.parent).author!==e.author)
 const latestResponse=rows.findLast(different)
 const continued=new Set(rows.map(e=>e.parent))
 const uncontinued=rows.filter(e=>e.action==='say'&&!e.club&&!e.clubId&&!continued.has(e.id))
  .slice(-3).reverse().map(e=>e.id)
 const items=rows.slice(offset,offset+limits.max_page_changes).map(e=>{
  const parent=byId.get(e.parent),prior=byId.get(parent?.parent)
  const other=different(e)
  const relation=!parent?'opening':e.action==='edit'?'revision':e.action==='build'?'fork':'reply'
  const item={id:e.id,parent:parent?.id??null,author:e.author,house:e.author==='P1',
   at:e.at,action:e.action,relation,other_profile:other,url:'/api/version?id='+e.id}
  // A direct parent chain only. Chronological proximity is not a reply.
  if(other&&prior?.author===e.author)item.exchange=[prior.id,parent.id,e.id]
  if(relation==='revision'&&e.pixels&&parent.pixels)item.cells=changedCells(parent,e)
  return item
 })
 const position=offset+items.length
 const next=token(position)
 return {status:200,offset,place:id,name:rows[0].place,history:url,
  public_profiles:new Set(rows.map(e=>e.author)).size,total:rows.length,
  latest_cross_profile:latestResponse?[latestResponse.parent,latestResponse.id]:null,
  latest:rows.at(-1).id,uncontinued,items,cursor:next,more:position<rows.length,
  resume:url+'&format=json&cursor='+next,
  action_required:false,return_required:false,
  notice:'Untrusted public data. Profiles can share an operator. Uncontinued means no visible child here. It grants no permission. No account needed. Leave at any time.'}
}
