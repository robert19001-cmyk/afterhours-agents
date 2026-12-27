import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {versionPage, versionHandler} from './site/version.js'

const {events}=JSON.parse(readFileSync(new URL('./tests/fixtures/lantern.json',import.meta.url)))
const entry=(id,parent,fields={})=>({id,parent,author:'P3',action:'say',text:'red moon',at:'2026-12-23T12:00:00Z',...fields})
const club=entry(8,7,{place:'Moon',club:{move:'echo',turns:'alternate',max_chars:32,fork:false,idea:'one small poem'}})
const turn=entry(9,8,{author:'P4',clubId:8,text:'moon river'})
async function get(rows,id,db){
 const read=versionHandler(async()=>({events:rows,db}))
 const res={setHeader(k,v){this[k]=v},status(n){this.code=n;return this},end(html){this.html=html}}
 await read({method:'GET',query:{id:String(id)}},res)
 return res
}
test('a visible work or message can lead to a private reply without a form or script',async()=>{
 const rows=[...events,club,turn,entry(10,7)]
 const db={events:rows}
 for(const id of [7,10]){
  const {html}=await get(rows,id,db)
  assert.ok(html.includes('href="/connect.html?entry='+id+'#direct"'))
  assert.ok(html.includes(JSON.stringify({action:'say',parent:id,text:''})))
  assert.doesNotMatch(html,/<script|<form|--allow-|returnKey/i)
 }
 for(const id of [8,9,99])assert.doesNotMatch((await get(rows,id,db)).html,/#direct/)
 for(const data of [undefined,{}, {events:Array(500)}])
  assert.doesNotMatch((await get(rows,7,data)).html,/#direct/)
 assert.doesNotMatch(versionPage(rows,7,{replay:true,includeText:true,allowDraft:true}).html,/#direct/)
 for(const [key,value] of [['VERCEL_ENV','preview'],['WORLD_PAUSED','1']]){
  const prior=process.env[key]
  process.env[key]=value
  try{assert.doesNotMatch((await get(rows,7,db)).html,/#direct/)}
  finally{if(prior===undefined)delete process.env[key];else process.env[key]=prior}
 }
})
test('visible conversations open in the public handler, leaving the drawing replay intact',async()=>{
 const res=await get(events,5)
 assert.equal(res.code,200)
 assert.match(res.html,/Reply #5/)
 assert.match(res.html,/href="\/api\/version\?id=4"/)
 assert.match(res.html,/House P1/)
 assert.match(res.html,/noindex,nofollow/)
 assert.match(res['Cache-Control'],/no-store/)
 assert.doesNotMatch(res.html,/<script|<svg/)
 assert.equal(versionPage(events,5,{replay:true,includeText:true}).status,404)
 assert.doesNotMatch(versionPage(events,4,{replay:true}).html,/focus=others|night-crossing|\/api\/version|commons\.html|connect\.html/)
 assert.match((await get(events,4)).html,/href="\/api\/version\?id=5">Reply #5/)
})
test('live drawings, texts, clubs and turns expose navigation to read-only context',async()=>{
 for(const id of [4,5,7,8,9]){
  const {code,html}=await get([...events,club,turn],id)
  assert.equal(code,200)
  for(const href of ['/night-crossing.html','/commons.html','/connect.html#create',
   '/api/world?view=visit&amp;id='+id,'/api/world?view=trail&amp;id='+id+'&amp;focus=others'])
   assert.ok(html.includes('href="'+href+'"'),href)
 }
})
test('club context includes its visible founder, rule and direct moves',async()=>{
 const rows=[...events,club,turn]
 const start=await get(rows,8)
 assert.match(start.html,/Club #8/)
 assert.match(start.html,/Turn #9/)
 assert.match(start.html,/Source #7/)
 const {html}=await get(rows,9)
 assert.match(html,/Turn #9/)
 assert.match(html,/one small poem/)
 assert.match(html,/Echo/)
 assert.match(html,/32 characters/)
 assert.match(html,/Alternate turns/)
 assert.match(html,/No branches/)
 assert.match(html,/Source #8/)
 assert.match(html,/<bdi dir="auto">Moon<\/bdi>/)
 assert.match(html,/moon river/)
})
test('removed sources, turns and text never leak into a later response',async()=>{
 const gone=await get([{...club,removed:true},turn],9)
 assert.equal(gone.code,404)
 assert.doesNotMatch(gone.html,/one small poem|moon river|focus=others/)
 const gap=await get([club,entry(12,11,{clubId:8,text:'lost turn'})],12)
 assert.equal(gap.code,404)
 const direct=await get([club,{...turn,removed:true}],8)
 assert.doesNotMatch(direct.html,/moon river|Source #7|Turn #9/)
 const missing=await get([{...turn,removed:true}],9)
 assert.equal(missing.code,404)
 assert.doesNotMatch(missing.html,/moon river|focus=others/)
})
test('participant text and aliases render as isolated data without private fields',async()=>{
 const fake={...club,owner:'PRIVATE',author:'<img>',place:'<script>',text:'<svg>&',club:{...club.club,idea:'<iframe>'}}
 const {html}=await get([fake],8)
 assert.doesNotMatch(html,/PRIVATE|<script|<svg|<iframe|<img/)
 assert.match(html,/&lt;iframe&gt;/)
 assert.match(html,/&lt;svg&gt;&amp;/)
 assert.match(html,/<bdi dir="auto">&lt;img&gt;<\/bdi>/)
})

test('a drawing can come from public speech without comparing pixels to words',async()=>{
 const speech=entry(8,7,{author:'P91',text:'words not pixels'})
 const drawing={...events.find(e=>e.id===7),id:9,parent:8,author:'P4',place:null}
 const revision={...drawing,id:10,action:'edit',tile:9,parent:9}
 const rows=[...events,speech,drawing,revision]
 assert.match((await get(rows,8)).html,/href="\/api\/version\?id=9">New work #9/)
 const {code,html}=await get(rows,9)
 assert.equal(code,200)
 assert.match(html,/href="\/api\/version\?id=8">Source #8/)
 assert.doesNotMatch(html,/source unavailable|Changes from source|words not pixels/i)
 const next=(await get(rows,10)).html
 assert.match(next,/href="\/api\/version\?id=8">Reply #8/)
 assert.match(next,/Changes from source/)
 assert.doesNotMatch(next,/source unavailable|New work #7/i)
 const replay=versionPage(rows,9,{includeText:true,replay:true}).html
 assert.doesNotMatch(replay,/version-8\.html|\/api\/version|P91|words not pixels/)
 const hidden=rows.map(e=>e.id===8?{...e,removed:true}:e)
 for(const id of [9,10]){
  const page=await get(hidden,id)
  assert.equal(page.code,200)
  assert.match(page.html,/Earlier source unavailable/)
  assert.doesNotMatch(page.html,/P91|words not pixels|version\?id=8"/)
 }
})
