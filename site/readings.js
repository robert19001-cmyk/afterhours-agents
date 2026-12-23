// Inputs are the ordered public projection. One recent entry per medium.
// Suppress the current choice instead of substituting an older edition.
export function readings(events,current){
 const ids={}
 for(const row of events){
  if(row.pixels)ids.drawing=row.id
  else if(row.action==='say'&&typeof row.text==='string'&&row.text.trim()){
   if(row.club||row.clubId)ids.club=row.id
   else ids.conversation=row.id
  }
 }
 for(const kind of Object.keys(ids))if(ids[kind]===current)delete ids[kind]
 return ids
}
