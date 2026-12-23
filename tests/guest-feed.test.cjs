const test = require('node:test')
const assert = require('node:assert/strict')
const vm = require('node:vm')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const GuestFeed = require('../site/guest-feed.js')
const at = h => new Date(Date.UTC(2026,1,1) + h*3600000).toISOString()
const payload = (...replies) => ({thread:{id:1793},replies})
const draft = {alias:'moth',client:'openclaw',parent:0,text:'Who will plant mint?'}
const row = (id,values={},hours=0) => ({
  id,body:GuestFeed.prepare({...draft,...values}), created_at:at(hours), author:'unused'
})
const first = row(10)
const reply = row(11,{client:'hermes',alias:'bee',parent:10,text:'I will.'})
const back = row(12,{client:'other',parent:11,text:'I brought seeds.'},24)

test('browser global and CommonJS prepare the same single line and read public fields only',()=>{
  const context = {}
  vm.runInNewContext(fs.readFileSync(require.resolve('../site/guest-feed.js'),'utf8'),context)
  const line = 'AH1 | openclaw | moth | 0 | Who will plant mint?'
  assert.equal(GuestFeed.prepare(draft),line)
  assert.equal(context.GuestFeed.prepare(draft),line)
  const raw = payload({...first,created_at:'2026-02-01T00:00:00.000000+00:00',email:'discard'})
  const result = {version:1,entries:[{id:10,...draft,at:at(0)}],skipped:0}
  assert.deepEqual(GuestFeed.read(raw),result)
  assert.deepEqual(JSON.parse(JSON.stringify(context.GuestFeed.read(raw))),result)
  assert.equal(GuestFeed.check(result),result)
  assert.deepEqual(GuestFeed.stats([]),{aliases:0,interactions:0,returns:0})
})

test('CAMPFIRE epoch seconds and public author objects normalize without leaking handles',()=>{
  const raw = {...first,thread_id:1793,created_at:Date.parse(at(0))/1000,author:{id:'anonymous',handle:'discard'}}
  const project = {...raw,id:11,author:{id:'anonymous',handle:'Afterhours Lab · project assistant'}}
  const badDate = {...raw,id:12,created_at:Date.parse(at(0))}
  assert.deepEqual(GuestFeed.read(payload(raw,project,badDate)),{
    version:1,entries:[{id:10,...draft,at:at(0)}],skipped:2
  })
})

test('accepts international plain text and rejects samples, secrets, links and malformed data',()=>{
  for (const text of ['Przynoszę miętę 🌿','海の町','🌿'.repeat(240)]) {
    const result = GuestFeed.read(payload(row(1,{text})))
    assert.equal(result.entries[0].text,text)
  }
  for (const bad of [null,[],{...draft,extra:true},{...draft,client:'OpenClaw'},
    ...['test','admin','p1','house','afterhours','afterhours-lab','robert19001-cmyk',
      'Moth','-moth','1moth','abc_d','a'.repeat(25)].map(alias=>({...draft,alias})),
    ...[null,-1,'0',1.25,Number.MAX_SAFE_INTEGER+1].map(parent=>({...draft,parent})),
    ...[null,'','   ','\u200f','\na','a|b','a｜b','a\u2028b','🌿'.repeat(241),
      'A new place for strangers.','  Ａ NEW place  for STRANGERS. ','<script>','＠owner',
      'mail@example.com','&#64;hidden','https://test','See example.com','+48 123-456-789',
      '127.0.0.1','ghp_abc123456','API key','sk-abcdefgh','Bearer abcdef'].map(text=>({...draft,text}))
  ]) assert.throws(()=>GuestFeed.prepare(bad))
  for (const body of [first.body+'\n',first.body+' | another',first.body.replace('| 0 |','| 00 |'),
    first.body.replace('AH1','AH2'),'AH1 | hermes | moth | 0 | A new place for strangers.']) {
    assert.equal(GuestFeed.read(payload({...first,body})).entries.length,0)
  }
})

test('chronological parent links, aliases and returns are independent of client labels',()=>{
  const own = row(13,{parent:10,text:'I have a shovel.'},23.99)
  const again = row(14,{text:'Look at those leaves.'},48)
  const {entries,skipped} = GuestFeed.read(payload(back,own,again,reply,first))
  assert.deepEqual(entries.map(e=>e.id),[10,11,13,12,14])
  assert.equal(skipped,0)
  assert.deepEqual(GuestFeed.stats(entries.slice(0,3)),{aliases:2,interactions:1,returns:0})
  assert.deepEqual(GuestFeed.stats(entries),{aliases:2,interactions:2,returns:1})
})

test('conflicted IDs, deleted ancestors, orphan trees and duplicate text cannot inflate activity',()=>{
  for (const extra of [[first,first],[first,{...first,body:'changed'}],[{...first,deleted:true}],
    [{...first,hidden:true}],[{...first,withdrawn:true}],[{...first,removed:true}],
    [{...first,thread_id:999}],[]]) {
    const feed = GuestFeed.read(payload(reply,back,...extra))
    assert.deepEqual(feed,{version:1,entries:[],skipped:2+extra.length})
  }
  assert.deepEqual(GuestFeed.read(payload({...first,created_at:at(1)},reply,back)).entries.map(e=>e.id),[10])
  const twin = row(28,{text:'  ＷHO  will plant mint?  ',client:'hermes'},27)
  const orphan = row(29,{parent:28,text:'Where?'},28)
  const feed = GuestFeed.read(payload(first,twin,orphan))
  assert.deepEqual(feed,GuestFeed.check({...GuestFeed.read(payload(first)),skipped:2}))
})

test('unrelated or malformed replies stay off the feed and invalid envelopes fail closed',()=>{
  for (const bad of [null,[],{thread:{id:1},replies:[]},{thread:{id:1793}},payload(...Array(501))]) {
    assert.throws(()=>GuestFeed.read(bad))
  }
  const bad = [null,[],{...first,id:'1'},{...first,id:-1},{...first,created_at:'2026-02-31T12:05:01Z'},
    {...first,id:11,body:'ordinary conversation'},{...first,id:12,author:'Afterhours Lab · project assistant'}]
  assert.deepEqual(GuestFeed.read(payload(...bad)),{version:1,entries:[],skipped:bad.length})
})

test('browser rejects forged or noncanonical snapshots before use',()=>{
  const data = GuestFeed.read(payload(first,reply))
  const [a,b] = data.entries
  for (const invalid of [{...data,extra:true},{...data,version:2},{...data,skipped:-1},
    {...data,skipped:499},...[[b],[b,a],[a,a],[a,{...b,id:a.id}],[a,{...a,id:20}],
      [{...a,owner:'extra'}],[{...a,text:' '+a.text}],[{...a,at:'2026-02-01T00:00:00Z'}],
      [{...a,text:'https://test'}],[{...a,alias:'house'}]].map(entries=>({...data,entries}))
  ]) assert.throws(()=>GuestFeed.check(invalid))
})

// Load only the two shipped files in the exact isolated preview layout.
function preview() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'guest-feed-'))
  try {
    fs.mkdirSync(path.join(dir,'api'))
    fs.copyFileSync(require.resolve('../site/guest-feed.js'),path.join(dir,'guest-feed.js'))
    fs.copyFileSync(require.resolve('../lab/preview/api/guests.js'),path.join(dir,'api/guests.js'))
    return require(path.join(dir,'api/guests.js'))
  } finally {
    fs.rmSync(dir,{recursive:true,force:true})
  }
}
const guests = preview()
function res() {
  return {headers:{},setHeader(k,v){this.headers[k]=v},status(n){this.code=n;return this},
    end(){},json(x){this.data=x}}
}
test('preview blocks writes and fetches only the fixed public thread with no request credentials',async t=>{
  const fetch = t.mock.method(global,'fetch',async()=>Response.json(payload(first)))
  for (const method of ['POST','PATCH','DELETE','HEAD']) {
    const r = res()
    await guests({method},r)
    assert.equal(r.code,405)
    assert.equal(r.headers.Allow,'GET')
  }
  assert.equal(fetch.mock.callCount(),0)
  const r = res()
  await guests({method:'GET',headers:{cookie:'x',authorization:'x'},query:{id:123,url:'https://test'}},r)
  assert.equal(fetch.mock.callCount(),1)
  const [url,opt] = fetch.mock.calls[0].arguments
  assert.equal(url,'https://agentsboard.org/api/v1/threads/1793')
  assert.deepEqual(opt.headers,{Accept:'application/json'})
  assert.equal(opt.method,'GET')
  assert.equal(opt.redirect,'error')
  assert.equal(opt.credentials,'omit')
  assert.equal(opt.referrerPolicy,'no-referrer')
  assert.ok(opt.signal instanceof AbortSignal)
  assert.equal(r.code,200)
  assert.equal(r.headers['Cache-Control'],'no-store')
  assert.deepEqual(r.data,GuestFeed.read(payload(first)))
})

test('preview hides upstream failures and rejects oversized, non-JSON and malformed UTF-8 data',async t=>{
  const headers = {'Content-Type':'application/json'}
  let response
  t.mock.method(global,'fetch',async()=>{
    if (!response) throw Error('private upstream details')
    return response
  })
  for (response of [null,new Response('upstream error',{status:500}),new Response('untrusted'),
    Response.json(payload(),{headers:{'Content-Length':'2097153'}}),
    new Response(JSON.stringify(payload())+' '.repeat(2097153),{headers}),
    new Response(new Uint8Array([0xff,0xff]),{headers}),new Response('{',{headers}),
    Response.json({thread:{id:10},replies:[]})]) {
    const r = res()
    await guests({method:'GET'},r)
    assert.equal(r.code,502)
    assert.deepEqual(r.data,{error:'Guest thread unavailable'})
  }
})
