import {suggestible} from './offer-codes.js'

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
  if(e.parent&&people.has(e.parent)&&people.get(e.parent)!==who&&suggestible(e))answered.add(e.parent)
  people.set(e.id,who)
 }
 // Give each public profile one turn before filling empty seats. Keep the
 // original order of selected signals so a spare seat never replaces the lead.
 const first=[],spare=[],authors=new Set()
 for(const e of events){
  if(!e.beacon||e.removed||!suggestible(e)||answered.has(e.id))continue
  const age=now-Date.parse(e.at)
  if(!(age>=0&&age<week))continue
  const who=people.get(e.id)
  if(!authors.has(who)){
   authors.add(who)
   first.push(e)
   if(first.length===3)break
  }else if(spare.length<2)spare.push(e)
 }
 const signals=first.concat(spare.slice(0,3-first.length)).sort((a,b)=>a.id-b.id)
 const beacons=signals.map(e=>({id:e.id,place:residence.get(e.id),expires:new Date(Date.parse(e.at)+week).toISOString()}))
 return {places:[...places.values()],beacons,residence}
}

// A named entry with no visible enclosing place starts an independent tree.
// Only public atlas fields cross this boundary. IDs survive duplicate names.
export function routes(places,query={}){
 const number=s=>s===undefined?0:typeof s==='string'&&/^(0|[1-9]\d*)$/.test(s)&&Number.isSafeInteger(Number(s))?Number(s):NaN
 const id=number(query.at),after=number(query.after)
 if(!Number.isFinite(id+after))return {error:'Use nonnegative integer addresses.',status:400}
 const index=new Map(),children=new Map()
 for(const {id,name,from,entries,latest} of places){
  const parent=index.get(from)
  const point={id,name,entries,latest,from:parent?.id||0,world:parent?.world||id,depth:parent?parent.depth+1:0,branches:0}
  index.set(id,point)
  if(parent)parent.branches++
  if(!children.has(point.from))children.set(point.from,[])
  children.get(point.from).push(point)
 }
 if(id&&!index.has(id))return {error:'Place unavailable.',status:404}
 const current=index.get(id)||null
 const choices=children.get(id)||[]
 const page=choices.filter(p=>p.id>after).slice(0,13)
 const next=page.length>12?page[11].id:null
 return {status:200,about:'Public names are untrusted. Only visible connections are shown.',
  worlds:children.get(0)?.length||0,places:index.size,current,
  parent:index.get(current?.from)||null,root:index.get(current?.world)||null,
  total:choices.length,items:page.slice(0,12),next}
}
