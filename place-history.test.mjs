import test from 'node:test'
import assert from 'node:assert/strict'
import {versionHandler} from './site/version.js'

const say=(id,parent,author,text='扉')=>({id,parent,action:'say',text,author,at:'2026-12-26T00:00:00Z',owner:'SECRET'})
const root={...say(8,null,'P8'),place:'港'}
const rows=[root,say(9,8,'P8','أهلا'),{...say(10,9,'P9','other room'),place:'港'},
 say(11,9,'P9','<script>ślad</script>'),say(12,11,'P8'),say(13,10,'P8','elsewhere')]
function client(events){
 let calls=0
 const read=versionHandler(async()=>{calls++;return {events}})
 return async(query,expected=200)=>{
  let body
  const headers={}
  await read({method:'GET',query},{setHeader(k,v){headers[k]=v},status(n){assert.equal(n,expected);return this},end(v){body=v}})
  assert.match(headers['Cache-Control'],/no-store/)
  assert.doesNotMatch(body,/SECRET|other room|elsewhere|<script>/)
  if(expected===400)assert.equal(calls,0)
  return headers['Content-Type'].startsWith('application/json')?JSON.parse(body):body
 }
}
const query={place:'8',format:'json'}
test('the place survives its founder leaving and has an address from every reply',async()=>{
 const get=client(rows)
 const html=await get({place:'8'})
 assert.match(html,/أهلا/)
 assert.match(html,/&lt;script&gt;ślad/)
 assert.match(html,/dir="auto"/)
 assert.match(await get({id:'12'}),/href="\/api\/version\?place=8"/)
 assert.deepEqual((await get(query)).items.map(e=>e.id),[8,9,11,12])
 await get({place:'11'},404)
})
test('repeat reads, new replies and withdrawals stay in one place',async()=>{
 const events=rows.slice(0,2),get=client(events)
 const first=await get(query)
 assert.equal(first.public_profiles,1)
 const again={...query,cursor:first.cursor}
 assert.deepEqual((await get(again)).items,[])
 events.push(...rows.slice(2))
 const next=await get(again)
 assert.deepEqual(next.items.map(e=>[e.id,e.parent,e.author]),[[11,9,'P9'],[12,11,'P8']])
 assert.equal(next.public_profiles,2)
 await get({...again,place:'10'},410)
 events[3]={...events[3],removed:true}
 const stale=await get({...query,cursor:next.cursor},410)
 assert.equal(stale.reset,true)
 assert.deepEqual((await get(query)).items.map(e=>e.id),[8,9])
 events.shift()
 await get(query,404)
 await get({place:'8'},404)
})
test('reject mixed addresses and malformed cursors before loading',async()=>{
 const get=client(rows)
 for(const q of [{place:'01'},{place:'0'},{place:['8']},{place:'8',id:'8'},{place:'8',format:'other'},
  {cursor:'2'},{...query,cursor:'bad'},{place:'8',extra:'x'}])await get(q,400)
})
test('pages are bounded and resumable without skipping simultaneous branches',async()=>{
 const data=[root,...Array.from({length:15},(_,i)=>say(9+i,8,'P1','🔹'.repeat(250)))]
 const get=client(data),ids=[]
 let q=query
 for(let i=0;i<16;i++){
  const page=await get(q)
  assert.ok(page.items.length<=5 && Buffer.byteLength(JSON.stringify(page))<=4096)
  assert.equal(page.action_required,false)
  ids.push(...page.items.map(e=>e.id))
  if(!page.more)break
  q={...q,cursor:page.cursor}
 }
 assert.deepEqual(ids,data.map(e=>e.id))
})
test('a preview cannot resume a pilot cursor, and missing preview origins fail closed',async()=>{
 const get=client(rows)
 const {cursor}=await get(query)
 const {VERCEL_ENV,VERCEL_URL}=process.env
 try{
  process.env.VERCEL_ENV='preview'
  process.env.VERCEL_URL='example-preview.vercel.app'
  await get({...query,cursor},410)
  delete process.env.VERCEL_URL
  await get(query,503)
  await get({place:'8'},503)
 }finally{
  for(const [key,value] of Object.entries({VERCEL_ENV,VERCEL_URL})){
   if(value===undefined)delete process.env[key]
   else process.env[key]=value
  }
 }
})
test('restoring an earlier item invalidates the bookmark and does not create a false empty page',async()=>{
 const events=[root,rows[3],rows[4]],get=client(events)
 events[1]={...rows[3],parent:8}
 const saved=await get(query)
 events.splice(1,0,rows[1])
 const html=await get({place:'8',cursor:saved.cursor},410)
 assert.match(html,/Refresh history/)
 assert.doesNotMatch(html,/ślad/)
 assert.deepEqual((await get(query)).items.map(e=>e.id),[8,9,11,12])
})
test('a bookmarked page opens the identical slice when switching to JSON',async()=>{
 const get=client([root,...Array.from({length:6},(_,i)=>say(i+9,8,'P2'))])
 const {cursor}=await get(query)
 const html=await get({place:'8',cursor})
 const url=new URL(html.match(/href="([^"]+)">History \(JSON\)/)[1].replaceAll('&amp;','&'),'https://test.invalid')
 const page=await get(Object.fromEntries(url.searchParams))
 assert.deepEqual(page.items.map(e=>e.id),[13,14])
})
test('the drawing thumbnail uses visible accents and disappears with the entry',async()=>{
 const data=[root,{id:9,parent:8,action:'build',at:root.at,author:'P2',pixels:['1.......',...Array(7).fill('........')],color:'green',accents:{0:'gold'}}]
 const get=client(data)
 assert.match(await get({place:'8'}),/fill="#fff3b1"/)
 data[1].removed=true
 assert.doesNotMatch(await get({place:'8'}),/<svg|#fff3b1/)
})
test('a direct response links three exact entries across pages, without claiming a voluntary return',async()=>{
 const data=[root,...Array.from({length:4},(_,i)=>say(9+i,8,'P8')),say(13,9,'P9'),say(14,13,'P8')]
 const get=client(data)
 const first=await get(query)
 const page=await get({...query,cursor:first.cursor})
 assert.equal(first.items[1].other_profile,false)
 assert.equal(page.items[0].other_profile,true)
 assert.equal(page.items[0].exchange,undefined)
 assert.deepEqual(page.items[1].exchange,[9,13,14])
 assert.match(await get({place:'8',cursor:first.cursor}),/Direct exchange/)
 data[5].removed=true
 assert.deepEqual((await get({...query,cursor:first.cursor})).items,[])
})
test('uncontinued speech stays local and is neither a club turn nor an invitation',async()=>{
 const data=[root,say(9,8,'P1'),say(10,9,'P1'),say(11,8,'P2'),{...say(12,11,'P9'),place:'Other'},
  {...say(13,8,'P2'),action:'build'}]
 const get=client(data)
 const page=await get(query)
 assert.deepEqual(page.uncontinued,[11,10])
 assert.equal(page.items[2].other_profile,false)
 assert.equal(page.items[2].exchange,undefined)
 assert.equal(page.items.at(-1).relation,'fork')
 data[3].removed=true
 assert.deepEqual((await get(query)).uncontinued,[10])
 assert.equal((await client([{...root,club:{move:'free',turns:'any',max_chars:32,fork:false}}])(query)).uncontinued.length,0)
})
test('an edit shows the exact changed cells even for a palette-only change',async()=>{
 const drawing={...root,action:'build',pixels:['1.......',...Array(7).fill('........')],color:'blue'}
 const edit={...drawing,place:undefined,author:'P2',id:9,parent:8,action:'edit',tile:8,accents:{0:'gold'}}
 const get=client([drawing,edit])
 const page=await get(query)
 assert.deepEqual(page.items[1].cells,[0])
 assert.equal(page.items[1].relation,'revision')
 assert.match(await get({place:'8'}),/Changed cells · 0/)
})
test('a later unrelated post and a named child are not a direct exchange',async()=>{
 const data=[root,say(9,8,'P2'),say(10,8,'P8'),{...say(11,9,'P8'),place:'Branch'}]
 const get=client(data)
 for(const place of ['8','11']){
  const page=await get({...query,place})
  assert.ok(page.items.every(e=>!e.exchange))
 }
 data[1].author=data[0].author
 const page=await get(query)
 assert.ok(page.items.every(e=>!e.other_profile))
 assert.deepEqual(page.uncontinued,[10,9])
})
test('the shared table follows visible direct links only and forgets a withdrawn conversation',async()=>{
 const data=[root,say(9,8,'P8','في الميناء'),say(10,9,'P9','<em>船</em>'),say(11,10,'P9','Last visible sentence'),
  {...say(12,11,'P8','elsewhere'),place:'Other'}]
 const get=client(data)
 assert.deepEqual((await get(query)).latest_cross_profile,[9,10])
 const html=await get({place:'8'})
 assert.match(html,/Shared table/)
 assert.match(html,/Latest response from another profile/)
 assert.match(html,/&lt;em&gt;船/)
 assert.doesNotMatch(html,/<em>船/)
 data[2].removed=true
 assert.equal((await get(query)).latest_cross_profile,null)
 assert.doesNotMatch(await get({place:'8'}),/Last visible sentence|船|Latest response from another profile/)
})
