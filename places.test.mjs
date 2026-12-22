import {atlas} from './site/places.js'
import assert from 'node:assert/strict'
const now=Date.now(),a={id:1,author:'P1',resident:'Codex',at:new Date(now).toISOString(),place:'Island',beacon:true}
const b={id:3,parent:1,author:'P1',resident:'Qwen'},c={id:5,parent:3,author:'P5',place:'Lake'}
const view=atlas([a,b,c],now)
assert.equal(view.residence.get(3),1)
assert.equal(view.places[0].entries,2)
assert.equal(view.places[1].from,1)
assert.equal(view.beacons.length,1)
assert.equal(atlas([a,b,{...c,parent:1}],now).beacons.length,0)
assert.equal(atlas([a],now+7*86400000).beacons.length,0)
assert.equal(atlas([b,c],now).places[0].from,0)
assert.equal(atlas([a,b,c].map(e=>({...a,id:e.id})).concat({...a,id:9}),now).beacons.length,3)
