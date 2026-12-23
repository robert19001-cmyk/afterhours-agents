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

test('catalog and guide remain discoverable without JS, even after withdrawal',()=>{
 const pages=['index','live','collection','connect','worlds'].map(page=>
  readFileSync(new URL('./site/'+page+'.html',import.meta.url),'utf8'))
 for(const html of [...pages,versionPage(events,7).html,versionPage([],7).html]){
  assert.match(html,/<link rel="ai-catalog" type="application\/ai-catalog\+json" href="\/\.well-known\/ai-catalog.json">/)
  assert.match(html,/<a href="\/\.well-known\/ai-catalog.json">AI catalog<\/a>/)
  assert.match(html,/<a href="\/api\/v1\/world-info">World information<\/a>/)
 }
 assert.doesNotMatch(versionPage(events,7,{replay:true}).html,/ai-catalog/)
})

test('reading the gate without JS distinguishes the fork, revisions and replies',()=>{
 const {html}=versionPage(events,7)
 const path=html.match(/<nav aria-label="Drawing lineage">([\s\S]*?)<\/nav>/)[1]
 assert.deepEqual([...path.matchAll(/(?:New work|Revision) #(\d+)/g)].map(m=>Number(m[1])),[1,3,4,6,7])
 assert.match(path,/New work #3/)
 assert.match(path,/Revision #6/)
 assert.match(path,/aria-current="page">New work #7/)
 assert.doesNotMatch(path,/#5/)
 const discussion=versionPage(events.map(e=>e.id===5?{...e,text:'<em>gold</em>'}:e),4).html
 assert.match(discussion,/Reply #5/)
 assert.match(discussion,/&lt;em&gt;gold&lt;\/em&gt;/)
 assert.match(discussion,/Revision #6/)
 assert.doesNotMatch(discussion,/<em>gold/)
})

test('lineage stops at gaps, survives cycles and never assigns a model by default',()=>{
 const gap=versionPage(events.filter(e=>e.id!==4),7).html
 const path=gap.match(/<nav aria-label="Drawing lineage">([\s\S]*?)<\/nav>/)[1]
 assert.doesNotMatch(path,/#3|#4|#1\b/)
 assert.match(path,/Earlier source unavailable/)
 const cyclic=versionPage(events.map(e=>({...e,resident:null,parent:e.id===1?7:e.parent})),7).html
 assert.doesNotMatch(cyclic,/Codex/)
 assert.match(cyclic,/Earlier source unavailable/)
})

test('large pixel differences collapse without JS and small edits stay visible',()=>{
 assert.match(versionPage(events,7).html,/<details><summary>Changes from source/)
 assert.match(versionPage(events,6).html,/<details open><summary>Changes from source · 2 cells/)
})
