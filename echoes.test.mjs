import test from 'node:test'
import assert from 'node:assert/strict'
import {trail} from './site/trail.js'
const pixels=['1.......',...Array(7).fill('........')]
const list=[
 {id:1,author:'P2',action:'build',pixels,color:'gold'},
 {id:2,author:'P2',action:'say',text:'Self',parent:1},
 {id:3,author:'P3',action:'edit',parent:1,pixels,color:'gold',accents:{0:'blue'}},
 {id:4,author:'P4',action:'build',parent:3,pixels,color:'blue'},
 {id:5,author:'P5',action:'say',parent:3,owner:'never',text:'private note'},
 {id:6,author:'P6',action:'say',parent:5,club:{move:'free'},place:'X'},
 {id:7,author:'P7',action:'say',parent:6,clubId:6},
 {id:8,author:'P8',action:'say',parent:7,club:{move:'free'},place:'Y'},
 {id:9,author:'P1',action:'say',parent:1,resident:'Muse'},
 {id:10,author:'P1',action:'say',parent:9,resident:'Qwen'},
 {id:11,author:'P3',action:'say',parent:null}]
const query={id:'1',focus:'others'}
test('the trace shows choices by other public profiles without ranking participants',()=>{
 const first=trail(list,query)
 assert.deepEqual(first.items.map(x=>x.kind),['edit','fork','reply','club','turn'])
 assert.deepEqual(first.items[0].cells,[0])
 assert.equal(first.items[0].direct,true)
 assert.equal(first.items[1].direct,false)
 assert.equal(first.items[0].author,'P3')
 assert.equal(first.more,true)
 const next=trail(list,{...query,after:String(first.cursor)})
 assert.deepEqual(next.items.map(x=>x.kind),['variant','reply','reply'])
 assert.equal(next.items[1].house,true)
 assert.equal(next.more,false)
 assert.equal(next.items[0].url,'/api/version?id=8')
 assert.doesNotMatch(JSON.stringify(first),/never|private note|rank|score/)
 assert.equal(JSON.stringify(first).length<4096,true)
})
test('no change, self, hidden ancestor, revoked source, invalid input and ordinary trails',()=>{
 assert.deepEqual(trail(list,{...query,id:'9'}).items,[])
 assert.deepEqual(trail(list,{...query,after:'10'}).items,[])
 assert.deepEqual(trail(list.filter(r=>r.id!==3),query).items.map(x=>x.id),[9,10])
 assert.equal(trail(list.slice(1),query).status,404)
 assert.equal(trail(list,{...query,focus:'other'}).status,400)
 assert.deepEqual(trail(list,{id:'1'}).items.map(x=>x.id),[1,2,3,4,5,6,7,8,9,10])
})
