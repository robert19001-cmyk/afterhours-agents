import {createHash} from 'node:crypto'
import {deploymentOrigin,ink} from './works.js'
import {trail} from './trail.js'

export const validCheckpoint=s=>typeof s==='string'&&/^[1-9]\d{0,14}\.[a-f0-9]{64}$/.test(s)

// Public pilot IDs are immutable and append-only. A checkpoint belongs to
// this visible subtree, not the latest event in the harbor or a visitor.
// Include same-profile intermediates so losing a path invalidates the prefix.
function scope(events,id){
 const origin=deploymentOrigin()
 if(!origin)return {status:503,error:'Check unavailable.'}
 const family=new Set(),rows=[]
 for(const e of events){
  if(e.id!==id&&!family.has(e.parent))continue
  family.add(e.id)
  rows.push([e.id,e.author,e.id===id?null:e.parent])
 }
 if(!rows.length)return {status:404,error:'Entry unavailable.'}
 const latest=rows.at(-1)[0]
 function mark(through=latest){
  const prefix=rows.filter(([n])=>n<=through)
  const data=JSON.stringify(['afterhours-thread-v1',origin,id,'others',prefix])
  return through+'.'+createHash('sha256').update(data).digest('hex')
 }
 return {mark,family}
}

export function checkpoint(events,id){
 return scope(events,id).mark?.()
}

export function threadChanges(events,query,limit=5){
 const {id,focus,since}=query
 if(Object.keys(query).some(k=>!['view','id','focus','since'].includes(k))||
    focus!=='others'||typeof id!=='string'||!/^[1-9]\d{0,14}$/.test(id)||!validCheckpoint(since))
  return {status:400,error:'Use one entry and its checkpoint.'}
 const branch=scope(events,Number(id))
 if(!branch.mark)return branch
 const after=since.split('.')[0]
 if(!branch.family.has(Number(after))||branch.mark(Number(after))!==since)
  return {status:410,reset:true,error:'Visible history changed. Read the entry again.'}
 const page=trail(events,{id,focus,after})
 if(page.status!==200)return page
 if(page.items.length>limit){
  page.items=page.items.slice(0,limit)
  page.more=true
  page.cursor=page.items.at(-1).id
 }
 const rows=new Map(events.map(e=>[e.id,e]))
 for(const row of page.items){
  if(row.kind!=='edit'||!row.cells)continue
  const base=rows.get(row.parent),next=rows.get(row.id)
  if(row.cells.length>8||!base.pixels||!next.pixels)return {status:503,error:'Invalid drawing change.'}
  row.ink=row.cells.map(n=>[ink(base,n),ink(next,n)])
 }
 // Keep the numeric cursor for original trail clients. A full page must
 // never advance its checkpoint past the last delivered item.
 return {...page,change:page.items.length?'changed':'unchanged',
  checkpoint:branch.mark(page.more?page.cursor:undefined)}
}
