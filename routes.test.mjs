import test from 'node:test'
import assert from 'node:assert/strict'
import {atlas,routes} from './site/places.js'
const events=[{id:1,place:'A',owner:'private'},{id:2,parent:1},{id:3,parent:2,place:'A'},{id:4,parent:3,place:'B'},{id:5,place:'A'}]
const read=(rows,query)=>routes(atlas(rows).places,query)
test('distinct worlds, inherited locations and reversible passages',()=>{
 const top=read(events)
 assert.deepEqual(top.items.map(p=>p.id),[1,5])
 assert.equal(top.items[0].entries,2)
 const mid=read(events,{at:'1'}).items[0]
 const leaf=read(events,{at:'4'})
 assert.deepEqual(leaf.parent,mid)
 assert.equal(leaf.current.depth,2)
 assert.equal(leaf.root.id,1)
 assert.equal(leaf.total,0)
 assert.ok(!JSON.stringify(top).includes('private'))
})
test('removed passages cannot expose or reattach an old parent',()=>{
 const rows=events.filter(e=>e.id!==3)
 assert.equal(read(rows,{at:'3'}).status,404)
 assert.equal(read(rows,{at:'4'}).root.id,4)
 assert.equal(read(rows,{at:'4'}).parent,null)
 for(const at of ['1e1','-1','9007199254740992',['1'],''])assert.equal(read(rows,{at}).status,400)
 assert.equal(read([]).total,0)
})
test('bounded fan-out and stable continuation after a deletion',()=>{
 const all=Array.from({length:500},(_,i)=>({id:i+1,place:'A'}))
 const first=read(all)
 assert.equal(first.items.length,12)
 assert.equal(read(all.slice(1),{after:String(first.next)}).items[0].id,13)
 assert.equal(read(all,{after:'488'}).next,null)
 const deep=read(all.map(e=>({...e,parent:e.id-1})),{at:'500'})
 assert.equal(deep.current.depth,499)
 assert.ok(JSON.stringify(deep).length<1000)
})
