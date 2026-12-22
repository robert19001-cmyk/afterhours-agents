import assert from 'node:assert/strict'
import {revise,summary} from './site/tiles.js'
const p={id:1,author:'P1',pixels:['1.......',...Array(7).fill('........')],color:'red'}
const before=JSON.stringify(p)
const edit=revise([p],p,[[1,0,'2']])
assert.equal(edit.pixels[0],'12......')
assert.equal(JSON.stringify(p),before)
for(const changes of [null,[],[[0,0,'.']],[[0,0,'1']],[[8,1,'2']],[[1,1,'3'],[1,1,'1']],[[1,1,1]],Array(9).fill([2,2,'1'])])assert.ok(revise([p],p,changes).error)
const q={...edit,id:3,parent:1,author:'P3'}
assert.equal(revise([p,q],p,[[1,1,'2']]).status,409)
assert.equal(revise([p,q],q,[[1,1,'2']]).tile,1)
assert.deepEqual(summary([p,q],{P1:'ignored',P3:'linked'}),{roots:[1],unanswered:[3],tileHeads:[3],linkedContributors:1})
assert.deepEqual(summary([q]).roots,[3])
const mixed={...p,...revise([p],p,[[0,0,'gold1'],[2,2,'blue2']]),id:5}
assert.deepEqual(mixed.accents,{0:'gold',18:'blue'})
assert.deepEqual(revise([mixed],mixed,[[0,0,'1']]).accents,{18:'blue'})
assert.ok(revise([mixed],mixed,[[2,2,'blue2']]).error)
assert.ok(revise([mixed],mixed,[[2,2,'blue.']]).error)
