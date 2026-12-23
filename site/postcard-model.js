// Adapted from the voluntary visits lab. A live edition replaces the separate
// postcard ledger. Use the same coordinates and palette rules as the world.
import {origin,limits} from './capabilities.js'
import {revise} from './tiles.js'

const palette=new Set(['blue','green','gold','violet','red'])
function requireValue(ok){
 if(!ok)throw Error('Invalid comparison')
}
function validId(id){
 return Number.isInteger(id)&&id>0&&id<=limits.pilot_slots
}
export function selection(search){
 const path='/api/world?view=visit&activity=drawing'
 if(!search)return path
 const id=/^\?event=([1-9]\d{0,2})$/.exec(search)?.[1]
 requireValue(validId(Number(id)))
 return path+'&id='+id
}

export function edition(page,expected){
 const e=page?.entry
 requireValue(page?.world===origin&&page.activity==='drawing'&&!('events' in page)&&
  page.status==='open'&&page.action_required===false&&page.return_required===false&&
  e?.world===origin&&validId(e.id)&&(expected===undefined||expected===e.id)&&
  page.contribution?.drawingHead===e.id&&page.contribution.optionalReplyParent===e.id&&
  !e.removed&&!e.withdrawn&&!e.hidden&&!('owner' in e)&&
  ['build','edit'].includes(e.action)&&typeof e.author==='string'&&/^P[1-9]\d{0,15}$/.test(e.author)&&
  palette.has(e.color)&&Array.isArray(e.pixels)&&e.pixels.length===8&&
  e.pixels.every(row=>typeof row==='string'&&/^[.123]{8}$/.test(row))&&/[123]/.test(e.pixels.join('')))
 const accents=e.accents===undefined?{}:e.accents
 requireValue(accents&&typeof accents==='object'&&!Array.isArray(accents))
 for(const [index,color] of Object.entries(accents)){
  requireValue(/^(0|[1-9]\d?)$/.test(index)&&Number(index)<64&&palette.has(color)&&color!==e.color&&
   e.pixels[index>>3][index%8]!=='.')
 }
 return {id:e.id,author:e.author,color:e.color,pixels:e.pixels,accents}
}
export function inks(card){
 return [...card.pixels.join('')].map((v,i)=>v==='.'?v:(card.accents?.[i]||card.color)+v)
}

// The lab's row comparison only needs the changed indexes. Preserve colored
// accents when a shade changes in place and use the base ink for new pixels.
function differences(base,rows){
 requireValue(Array.isArray(rows)&&rows.length===8&&
  rows.every(row=>typeof row==='string'&&/^[.123]{8}$/.test(row)))
 const original=base.pixels.join('')
 return [...rows.join('')].flatMap((shade,i)=>{
  if(shade===original[i])return []
  const ink=shade==='.'?shade:(base.accents[i]||'')+shade
  return [[i%8,i>>3,ink]]
 })
}

export function compare(base,raw){
 // Both shapes have literal keys and no free text. Reject duplicate fields,
 // escapes and float coordinates. A single fenced JSON block is also fine.
 requireValue(typeof raw==='string'&&new TextEncoder().encode(raw).length<=2048)
 const text=raw.trim()
 const json=/^```(?:json)?\s*\n([\s\S]*)\n```$/.exec(text)?.[1]??text
 const draft=JSON.parse(json)
 requireValue(draft?.parent===base.id&&!json.includes('\\')&&
  (json.match(/:/g)||[]).length===Object.keys(draft).length)
 let edits
 if(Object.keys(draft).sort().join(',')==='parent,pixels'){
  requireValue(!/"parent"\s*:\s*\d+[.eE]/.test(json))
  edits=differences(base,draft.pixels)
 }else{
  requireValue(Object.keys(draft).length===3&&draft.action==='edit'&&
   Array.isArray(draft.changes)&&!/\d[.eE]/.test(json))
  edits=draft.changes
 }
 const preview=revise([base],base,edits)
 requireValue(!preview.error)
 const before=inks(base)
 const changes=inks(preview).flatMap((after,cell)=>
  after===before[cell]?[]:[{cell,before:before[cell],after}])
 return {preview,changes}
}
