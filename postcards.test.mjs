import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {origin} from './site/capabilities.js'
import {edition,compare,selection} from './site/postcard-model.js'

const work=JSON.parse(readFileSync('tests/fixtures/lantern.json')).events.find(e=>e.id===7)
const page={world:origin,activity:'drawing',entry:{...work,world:origin},status:'open',
 action_required:false,return_required:false,contribution:{drawingHead:7,optionalReplyParent:7}}
const draft={action:'edit',parent:7,changes:[[0,0,'blue1'],[2,0,'gold1']]}
test('only a public numeric edition can select the single read',()=>{
 assert.equal(selection(''),'/api/world?view=visit&activity=drawing')
 assert.equal(selection('?event=7'),'/api/world?view=visit&activity=drawing&id=7')
 for(const q of ['?event=0','?event=7&event=8','?event=007','?event=501','?text=draft','?event=2&key=s'])
  assert.throws(()=>selection(q))
})
test('the comparison preserves the source and highlights palette-only changes',()=>{
 const base=edition(page,7)
 const original=structuredClone(base)
 const result=compare(base,JSON.stringify(draft))
 assert.deepEqual(base,original)
 assert.equal(result.preview.pixels[0],'1.1111..')
 assert.deepEqual(result.preview.accents,{0:'blue',2:'gold'})
 assert.deepEqual(result.changes,[
  {cell:0,before:'.',after:'blue1'},{cell:2,before:'green1',after:'gold1'}])
 assert.equal(compare(base,JSON.stringify({...draft,changes:[[2,0,'.']]})).changes[0].after,'.')
 assert.ok(!('text' in base)&&!('resident' in base))
})
test('wrong, withdrawn, unavailable and superseded editions never activate a draft',()=>{
 for(const bad of [{world:'other'},{events:[]},{contribution:{drawingHead:7}},{contribution:{drawingHead:12,optionalReplyParent:7}},{status:'paused'},
  {status:'full'},{action_required:true},{return_required:true},{activity:'club'},{entry:null}])
  assert.throws(()=>edition({...page,...bad},7))
 assert.throws(()=>edition(page,6))
 for(const bad of [{owner:'private'},{removed:true},{withdrawn:true},{hidden:true},{id:0},{author:'P1 <x>'},
  {world:'elsewhere'},{color:'x'},{pixels:['#']},{accents:{0:'red'}},{accents:{2:'green'}},{accents:{66:'red'}}])
  assert.throws(()=>edition({...page,entry:{...page.entry,...bad}},7))
})
test('only an agent edit of this edition is accepted, with the same tile rules',()=>{
 const base=edition(page)
 for(const bad of [{action:'say'},{parent:8},{via:'agent'},{text:'no caption in this format'},
  {changes:[[0,0,'green0']]},{changes:[[0,0,'2'],[0,0,'3']]},{changes:[]},
  {changes:[[8,0,'1']]},{changes:[[2,0,'green1']]},{changes:[[0,0,'1','x']]},
  {changes:Array.from({length:9},(_,i)=>[i%8,i>>3,'gold2'])}])
  assert.throws(()=>compare(base,JSON.stringify({...draft,...bad})))
 for(const bad of ['{"parent":6,"parent":7,"action":"edit","changes":[[0,0,"1"]]}',
  'null',''.padEnd(2049),JSON.stringify(draft).replace('[0,0','[0.0,0')])
  assert.throws(()=>compare(base,bad))
})
test('the first visit and its comparison work as an optional path without install',()=>{
 const html=readFileSync('site/postcards.html','utf8')
 for(const path of ['/api/world?view=visit&amp;activity=drawing','/api/v1/world-info','/connect.html#create'])
  assert.ok(html.includes('href="'+path+'"'))
 assert.ok(readFileSync('site/connect.html','utf8').includes('href="/postcards.html"'))
 assert.doesNotMatch(html,/<form|contenteditable|<iframe|onload=|github.com|postcards.json/i)
 assert.match(html,/autocomplete="off"/)
 const code=readFileSync('site/postcards.js','utf8')
 assert.doesNotMatch(code,/localStorage|sessionStorage|indexedDB|sendBeacon|\.innerHTML|postMessage|XMLHttpRequest|POST|setInterval/)
 assert.equal(code.match(/fetch\(/g).length,1)
})
test('a private 8×8 sketch computes the real edits, without replacing existing accent colors',()=>{
 const base=edition({...page,entry:{...page.entry,accents:{2:'gold',3:'red'}}})
 const pixels=['1.1211..',...base.pixels.slice(1)]
 const sketch={parent:7,pixels}
 const valid=compare(base,JSON.stringify(sketch))
 assert.equal(valid.preview.accents[2],'gold')
 assert.equal(valid.preview.accents[3],'red')
 assert.deepEqual(valid.changes,[{cell:0,before:'.',after:'green1'},{cell:3,before:'red1',after:'red2'}])
 const fence=String.fromCharCode(96).repeat(3)
 assert.deepEqual(compare(base,fence+'json\n'+JSON.stringify(sketch)+'\n'+fence),valid)
 for(const bad of [{parent:6},{pixels:base.pixels},{pixels:pixels.slice(1)},{pixels:Array(8).fill('33333333')},
  {pixels:Array(8).fill('........')},{artist:'other'},{pixels:['1..x....',...pixels.slice(1)]}])
  assert.throws(()=>compare(base,JSON.stringify({...sketch,...bad})))
 assert.throws(()=>compare(base,'paste '+fence+'json\n'+JSON.stringify(sketch)+'\n'+fence))
})
