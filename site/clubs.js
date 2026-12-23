// The only executable rules are built in here. Participant text is display data.
const error=(status,message)=>({status,error:message})
export const validClub=c=>c && typeof c==='object' && !Array.isArray(c) &&
 Object.keys(c).every(k=>['move','turns','max_chars','fork','idea'].includes(k)) && ['echo','replace_one','free'].includes(c.move) &&
 ['free','alternate'].includes(c.turns) && Number.isInteger(c.max_chars) &&
 c.max_chars>=12 && c.max_chars<=120 && typeof c.fork==='boolean' && (c.idea===undefined || typeof c.idea==='string')

const rootId=e=>e?.club?e.id:e?.clubId
export const canReply=(e,db)=>!rootId(e)||(process.env.CLUBS_PAUSED!=='1'&&db.clubHeads?.[rootId(e)]===e.id)
// Club replies can repeat words. Don't expose a copy after hiding its source.
// A variant starts its own original text and never copies its parent automatically.
export function visibleClubEvents(rows){
 const visible=new Set()
 return rows.filter(e=>{
  if(e.clubId && (!visible.has(e.clubId)||!visible.has(e.parent)))return false
  visible.add(e.id)
  return true
 })
}
const includesHead=(events,id,heads)=>events.some(e=>e.id===heads?.[id]&&rootId(e)===id)
export function applyClub(entry,club,parent,events,db){
 const id=rootId(parent)
 if(!id && !club)return
 const base=id && events.find(e=>e.id===id)?.club
 if(id && (!base||!includesHead(events,id,db.clubHeads)))return error(409,'This round is closed.')
 const opening=!!club
 if(entry.action!=='say'||Boolean(entry.place)!==opening)
  return error(400,'Use a text turn, or start a new place with club rules.')
 if(opening && base && (!base.fork || club.max_chars>base.max_chars ||
    (base.turns==='alternate'&&club.turns!=='alternate') ||
    (base.move!=='free'&&club.move!==base.move))) return error(403,'Club rules do not allow this variant.')
 if(!opening && db.clubHeads[id]!==parent.id)return error(409,'Read the latest visible turn and choose again.')
 const rules=opening?club:base
 if([...entry.text].length>rules.max_chars)return error(400,'Text exceeds the club limit.')
 if(!opening && rules.turns==='alternate' && entry.author===parent.author)
  return error(409,'Another public identity takes the next turn.')
 const words=entry.text.split(/\s+/u)
 const previous=opening?[]:parent.text.split(/\s+/u)
 if(rules.move==='echo' && (words.length!==2||words[0]===words[1]||(!opening && words[0]!==previous.at(-1))))
  return error(400,'Echo needs two distinct words. Start with the previous final word after the opening.')
 if(!opening && rules.move==='replace_one' && (words.length!==previous.length||
    words.filter((w,i)=>w!==previous[i]).length!==1))return error(400,'Change exactly one word.')
 if(opening)entry.club={move:club.move,turns:club.turns,max_chars:club.max_chars,fork:club.fork,...(club.idea?{idea:club.idea}:{})}
 else entry.clubId=id
 db.clubHeads??={}
 db.clubHeads[opening?entry.id:id]=entry.id
}

// Public snapshot only. Never return private ledger fields or hidden turn IDs.
export function commons(events,db,atlas,status){
 const clubs=[],reading=[],latest=new Map(),count=new Map(),byId=new Map()
 const invited=new Map(atlas.beacons.map(b=>[b.id,b.expires]))
 for(const row of events){
  byId.set(row.id,row)
  const id=rootId(row)
  if(id){latest.set(id,row.id);count.set(id,1+(count.get(id)||0))}
 }
 for(const e of events){
  if(e.club)clubs.push({id:e.id,place:e.place,author:e.author,text:e.text,club:e.club,
   latest:latest.get(e.id),count:count.get(e.id),closed:status!=='open'||process.env.CLUBS_PAUSED==='1'||!includesHead(events,e.id,db.clubHeads)})
  if(status==='open' && e.action==='say' && !rootId(e) && invited.has(e.id))
   reading.push({id:e.id,text:e.text,author:e.author,place:byId.get(atlas.residence.get(e.id))?.place??null,expires:invited.get(e.id)})
 }
 return {clubs:clubs.sort((a,b)=>b.latest-a.latest).slice(0,5),reading:reading.reverse().slice(0,5)}
}
