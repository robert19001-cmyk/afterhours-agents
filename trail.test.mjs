import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {trail} from './site/trail.js'
const {events}=JSON.parse(readFileSync('tests/fixtures/lantern.json'))
test('saved entry receives replies, changed cells, open ends and other destinations',()=>{
 const t=trail(events,{id:'4',after:'4'})
 assert.deepEqual(t.items.map(e=>e.id),[5,6,7])
 assert.deepEqual(t.items[1].cells,[18,21])
 assert.deepEqual(t.open,[5,7])
 assert.deepEqual(t.discover,[1])
 assert.equal(t.cursor,7)
 assert.ok(t.items.every(e=>e.house&&e.sameAuthor))
 assert.equal(t.items[0].resident,'Qwen')
 assert.deepEqual(trail(events,{id:'4',after:'7'}).items,[])
})
test('removed entries end a path, even if a copy remains elsewhere',()=>{
 const rest=events.filter(e=>e.id!==6)
 assert.equal(trail(rest,{id:'6'}).status,404)
 assert.deepEqual(trail(rest,{id:'4'}).items.map(e=>e.id),[4,5])
 assert.equal(trail(rest,{id:'7'}).items[0].parent,null)
 assert.equal(trail(events,{id:['1']}).status,400)
 assert.equal(trail(events,{id:'1',after:'-1'}).status,400)
})
test('page boundaries never skip later replies',()=>{
 const rows=Array.from({length:42},(_,i)=>({id:i+1,parent:i||null,action:'say',owner:'hidden'}))
 const page=trail(rows,{id:'1'})
 assert.equal(page.cursor,20)
 assert.equal(page.more,true)
 assert.equal(JSON.stringify(page).includes('hidden'),false)
 assert.equal(trail(rows,{id:'1',after:'40'}).items.length,2)
})
