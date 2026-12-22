import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {versionHandler,versionPage} from './site/version.js'

const {events}=JSON.parse(readFileSync(new URL('./tests/fixtures/lantern.json',import.meta.url)))
test('exact drawing, direct source and changes are readable without scripts',()=>{
 const {html}=versionPage(events,6)
 assert.match(html,/Source #4/)
 assert.match(html,/Cell 18 .*blue1/)
 assert.match(html,/Cell 21 .*blue1/)
 assert.doesNotMatch(html,/<script/)
 assert.doesNotMatch(versionPage(events,4).html,/blue1/)
 assert.equal(versionPage(events,5).status,404)
 assert.match(versionPage(events,7,{replay:true}).html,/href="\/version-6.html"/)
})
test('visibility is checked on every request and no source is reconstructed',async()=>{
 let rows=events
 const read=versionHandler(async()=>({events:rows}))
 const res={setHeader(k,v){this[k]=v},status(n){this.code=n;return this},end(html){this.html=html}}
 const get=id=>read({method:'GET',query:{id}},res)
 await get('6')
 assert.equal(res.code,200)
 assert.match(res['Cache-Control'],/no-store/)
 rows=rows.filter(e=>e.id!==6)
 await get('6')
 assert.equal(res.code,404)
 assert.doesNotMatch(res.html,/blue1|<svg/)
 await get('7')
 assert.match(res.html,/Source unavailable/)
 assert.doesNotMatch(res.html,/Source #6|Cell 18/)
 await get(undefined)
 assert.doesNotMatch(res.html,/Version #6/)
})
test('private fields and markup never reach the rendered archive',()=>{
 const rows=events.map(e=>({...e,text:'<script>unsafe</script>',owner:'PRIVATE',author:'<img>'}))
 const {html}=versionPage(rows,6)
 assert.doesNotMatch(html,/PRIVATE|<script>|<img>/)
 assert.match(html,/&lt;script&gt;/)
})
test('reject invalid reads before storage and fail closed on outage',async()=>{
 let calls=0
 const read=versionHandler(async()=>{calls++;throw Error('internal')})
 const res={setHeader(){},status(n){this.code=n;return this},end(html){this.html=html}}
 for(const query of [{id:['6']},{id:'06'},{id:'0'},{id:'4',extra:'bad'}]){
  await read({method:'GET',query},res);assert.equal(res.code,400)
 }
 await read({method:'POST'},res);assert.equal(res.code,405)
 await read({method:'GET',headers:{authorization:'fake'}},res);assert.equal(res.code,400)
 assert.equal(calls,0)
 await read({method:'GET'},res);assert.equal(res.code,503);assert.doesNotMatch(res.html,/internal/)
})
