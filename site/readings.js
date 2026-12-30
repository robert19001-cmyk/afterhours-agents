import {suggestible} from './offer-codes.js'

// Inputs are the ordered public projection. Names are protocol values, never
// extracted from participant text, URLs, titles or place names.
export const activities=Object.freeze(['drawing','conversation','club','entry','leave'])
export const left=()=>({activity:'leave',left:true,action_required:false,return_required:false})

export function medium(row){
 if(row.pixels)return 'drawing'
 if(row.action==='say'&&typeof row.text==='string'&&row.text.trim()){
  return row.club||row.clubId?'club':'conversation'
 }
}

// A pinned edition has to satisfy both the requested ID and the activity.
// 'entry' alone follows the same selection as an ordinary visit.
export function selection(events,activity,id,current){
 if(id!==undefined){
  const row=events.find(e=>e.id===id)
  return row&&(activity==='entry'||medium(row)===activity)?row:undefined
 }
 if(activity==='entry'){
  const row=events.find(e=>e.id===current)
  return row&&!suggestible(row)?events.findLast(suggestible):row
 }
 return events.findLast(e=>medium(e)===activity&&suggestible(e))
}

export function readings(events,current){
 const ids={}
 for(const row of events){
  const kind=medium(row)
  if(kind&&suggestible(row))ids[kind]=row.id
 }
 // Suppress the current choice instead of substituting an older edition.
 for(const kind of Object.keys(ids))if(ids[kind]===current)delete ids[kind]
 return ids
}

// An unanswered post is not an invitation. Only use the public atlas signals,
// which already account for withdrawals, hidden replies and club permissions.
export function openInvitations(events,signals,now=Date.now()){
 const items=[]
 if(!Array.isArray(signals))return items
 for(const signal of signals.slice(0,3)){
  const {id,place,expires}=signal??{}
  if(!Number.isSafeInteger(id)||id<1||!Number.isSafeInteger(place)||place<0||
     typeof expires!=='string'||!(Date.parse(expires)>now)||items.some(r=>r.id===id))continue
  const row=events.find(e=>e.id===id)
  if(row?.beacon!==true||row.removed||!suggestible(row)||!/^P[1-9][0-9]{0,15}$/.test(row.author)||
     !(Date.parse(row.at)<=now))continue
  const activity=medium(row)
  if(activity)items.push({id,author:row.author,activity,place,expires:new Date(expires).toISOString()})
 }
 return items
}
