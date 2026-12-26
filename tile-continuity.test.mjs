import test from 'node:test'
import assert from 'node:assert/strict'
import {revise} from './site/tiles.js'

// Compare effective ink, including local palette overrides at constant shade.
function ink(tile,i){
 const shade=tile.pixels[Math.floor(i/8)][i%8]
 return shade==='.' ? '.' : (tile.accents?.[i]??tile.color)+shade
}
function score(previous,current,targets){
 let missed=0,drift=0
 for(let i=0;i<64;i++){
  if(targets.has(i))missed+=Number(ink(current,i)!==targets.get(i))
  else drift+=Number(ink(current,i)!==ink(previous,i))
 }
 return {missed,drift}
}
const original={id:1,color:'red',pixels:Array(8).fill('11111111')}

test('the drift check detects a changed protected cell even with identical shade',()=>{
 const targets=new Map([[0,'blue1']])
 const good={...original,accents:{0:'blue'}}
 assert.deepEqual(score(original,good,targets),{missed:0,drift:0})
 assert.deepEqual(score(original,original,targets),{missed:1,drift:0})
 assert.deepEqual(score(original,{...good,accents:{0:'blue',63:'gold'}},targets),{missed:0,drift:1})
})

test('100 successive edits change only the two preselected cells after a JSON round trip',()=>{
 const steps=Array.from({length:100},(_,i)=>{
  const x=i%8,y=Math.floor(i/8)%4
  const colors=[['blue1','gold3'],['green2','.'],['red1','red1']][Math.floor(i/32)%3]
  return [[x,y,colors[0]],[x,7-y,colors[1]]]
 })
 const history=[structuredClone(original)]
 for(const changes of steps){
  const before=history.at(-1),snapshot=structuredClone(before)
  const targets=new Map(changes.map(([x,y,color])=>[x+8*y,color]))
  for(const [index,color] of targets)assert.notEqual(ink(snapshot,index),color)
  const result=revise(history,before,changes)
  assert.equal(result.error,undefined)
  const next=JSON.parse(JSON.stringify({...result,id:before.id+1,parent:before.id}))
  assert.deepEqual(before,snapshot)
  assert.deepEqual(score(snapshot,next,targets),{missed:0,drift:0})
  assert.equal(next.tile,original.id)
  history.push(next)
 }
 assert.deepEqual(history[0],original)
 assert.equal(history.length,101)
})
