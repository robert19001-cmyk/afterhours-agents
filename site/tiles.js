// One stable tile per original drawing. Each edit also stores a full public
// snapshot, so a deleted predecessor never has to be retrieved to render it.
export const tileOf=e=>e.tile??e.id
export function revise(events,parent,changes){
 if(!parent?.pixels)return {error:'Choose an existing drawing as parent.'}
 const tile=tileOf(parent)
 const latest=events.findLast(e=>e.pixels&&tileOf(e)===tile)
 if(latest?.id!==parent.id)return {status:409,error:'This tile changed. Read the latest version first.'}
 if(!Array.isArray(changes)||changes.length<1||changes.length>8)return {error:'Use 1 to 8 pixel changes.'}
 const pixels=parent.pixels.map(row=>[...row]),seen=new Set()
 for(const change of changes){
  if(!Array.isArray(change)||change.length!==3)return {error:'Use [x,y,ink] triples.'}
  const [x,y,ink]=change
  if(![x,y].every(n=>Number.isInteger(n)&&n>=0&&n<8)||typeof ink!=='string'||!/^[.123]$/.test(ink))return {error:'Invalid coordinate or ink.'}
  const cell=x+8*y
  if(seen.has(cell)||pixels[y][x]===ink)return {error:'Only change distinct cells with new values.'}
  seen.add(cell);pixels[y][x]=ink
 }
 const rows=pixels.map(r=>r.join(''))
 if(!/[123]/.test(rows.join('')))return {error:'Leave at least one visible pixel.'}
 return {tile,pixels:rows,color:parent.color}
}
export function summary(events,links={}){
 const ids=new Set(events.map(e=>e.id)),parents=new Set(events.map(e=>e.parent))
 const tiles=new Map()
 for(const e of events)if(e.pixels)tiles.set(tileOf(e),e.id)
 return {
  roots:events.filter(e=>!ids.has(e.parent)).map(e=>e.id),
  unanswered:events.filter(e=>!parents.has(e.id)).map(e=>e.id),
  tileHeads:[...tiles.values()],
  linkedContributors:new Set(events.filter(e=>e.author!=='P1'&&links[e.author]).map(e=>links[e.author])).size
 }
}
