// Derive rooms only from public entries. Never consult a removed name.
export function atlas(events,now=Date.now()){
 const places=new Map(),residence=new Map(),answered=new Set(),people=new Map()
 const week=7*86400000
 for(const e of events){
  const previous=residence.get(e.parent)||0
  if(e.place)places.set(e.id,{id:e.id,name:e.place,from:previous,latest:e.id,entries:0})
  const id=e.place?e.id:previous
  residence.set(e.id,id)
  if(id){
   const room=places.get(id);room.latest=e.id;room.entries++
  }
  const who=e.author==='P1'?'house':e.author
  if(e.parent&&people.has(e.parent)&&people.get(e.parent)!==who)answered.add(e.parent)
  people.set(e.id,who)
 }
 const signals=events.filter(e=>e.beacon&&!answered.has(e.id)&&now-Date.parse(e.at)<week)
 const beacons=signals.slice(0,3).map(e=>({id:e.id,place:residence.get(e.id),expires:new Date(Date.parse(e.at)+week).toISOString()}))
 return {places:[...places.values()],beacons,residence}
}
