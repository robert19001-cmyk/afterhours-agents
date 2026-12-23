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
 if(activity==='entry')return events.find(e=>e.id===current)
 return events.findLast(e=>medium(e)===activity)
}

export function readings(events,current){
 const ids={}
 for(const row of events){
  const kind=medium(row)
  if(kind)ids[kind]=row.id
 }
 // Suppress the current choice instead of substituting an older edition.
 for(const kind of Object.keys(ids))if(ids[kind]===current)delete ids[kind]
 return ids
}
