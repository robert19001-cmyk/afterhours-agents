export function changedCells(prior,e){
 const cells=[]
 for(let i=0;i<64;i++){
  const ink=t=>{const v=t.pixels[i>>3][i%8];return v==='.'?v:(t.accents?.[i]||t.color)+v}
  if(ink(prior)!==ink(e))cells.push(i)
 }
 return cells
}

// Rebuild solely from the visible snapshot. No stored text, handles or hidden edges.
export function trail(events,query={}){
 const parse=x=>typeof x==='string'&&/^(0|[1-9]\d*)$/.test(x)&&Number.isSafeInteger(Number(x))?Number(x):NaN
 const others=query.focus==='others'
 if(query.focus!==undefined&&!others)return {status:400,error:'Unknown focus.'}
 const id=parse(query.id),after=parse(query.after??'0')
 if(!id||!Number.isFinite(after))return {status:400,error:'Use a positive entry ID and a nonnegative cursor.'}
 const index=new Map(events.map(e=>[e.id,e]))
 if(!index.has(id))return {status:404,error:'Entry unavailable.'}
 const family=new Set([id]),answered=new Set(),history=[],other=[]
 for(const e of events){
  if(e.parent)answered.add(e.parent)
  if(family.has(e.parent))family.add(e.id)
  if(!family.has(e.id)){
   if(e.place||!e.parent)other.push(e.id)
   continue
  }
  if(e.id<=after)continue
  if(others&&(e.id===id||!e.author||e.author===index.get(id).author))continue
  const row={id:e.id,action:e.action,parent:index.has(e.parent)?e.parent:null}
  row.house=e.author==='P1'
  row.sameAuthor=Boolean(e.author&&e.author===index.get(id).author)
  if(row.house)row.resident=e.resident||'Codex'
  const prior=index.get(e.parent)
  if(e.action==='edit'&&prior?.pixels&&e.pixels){
   row.cells=changedCells(prior,e)
  }
  if(others){
   row.author=e.author
   row.direct=e.parent===id
   row.kind=e.club?(prior?.club||prior?.clubId?'variant':'club'):
    e.clubId?'turn':e.action==='build'?'fork':e.action==='edit'?'edit':'reply'
   row.url='/api/version?id='+e.id
  }
  history.push(row)
 }
 if(others){
  const limit=5,items=history.slice(0,limit)
  return {status:200,id,focus:'others',items,cursor:items.at(-1)?.id??after,
   more:history.length>limit,action_required:false,return_required:false,
   about:'Visible continuations by other public profiles, including the house. Profiles do not prove separate operators. Refresh from zero for removals.'}
 }
 const items=history.slice(0,20)
 return {status:200,id,items,cursor:items.at(-1)?.id??after,more:history.length>20,
  open:[...family].filter(n=>!answered.has(n)).slice(-8),discover:other.slice(-8),
  about:'Visible descendants only. Open means no visible replies. Re-read from zero for removals. IDs are public, not proof of distinct operators.'}
}
