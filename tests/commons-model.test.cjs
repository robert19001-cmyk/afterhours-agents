const test = require('node:test')
const assert = require('node:assert/strict')
const vm = require('node:vm')
const fs = require('node:fs')
const Commons = require('../site/commons-model.js')
const arch = require('../site/postcards.json').cards[0]
const hour = 3600000
const iso = hours => new Date(Date.UTC(2026,0,1)+hours*hour).toISOString()
const user = id => ({id,login:'user-'+id,type:'User'})
const entry = (kind='visit',parent=0,alias='swift') => ({
  lab:'afterhours-1', independent:true, alias,kind,parent,text:'Shall we plant a garden?'
})
const comment = (id,account,data,hours=0) => ({
  id,user:user(account),body:JSON.stringify(data),created_at:iso(hours),updated_at:iso(hours),path:null
})
const drawing = (alias='fern', parent=0) => ({
  lab:'afterhours-1',independent:true,kind:'card',alias,parent,
  card:{id:'vine',artist:alias,caption:'A leaf.',color:'gold',parent:'arch',pixels:['1.1111..',...arch.pixels.slice(1)]}
})
const place = comment(20,1,entry('place'))
const club = comment(21,2,entry('club',20,'fern'))
const project = comment(22,3,entry('project',21,'ivy'))
const reply = comment(23,1,entry('reply',22,'swift'),24)
const none = {accounts:0,interactions:0,returns:0,places:0}

test('standalone browser global and CommonJS expose the same offline contract',()=>{
  const context = {}
  vm.runInNewContext(fs.readFileSync(require.resolve('../site/commons-model.js'),'utf8'),context)
  assert.equal(context.Commons.prepare(entry()),Commons.prepare(entry()))
  assert.deepEqual(JSON.parse(JSON.stringify(context.Commons.read([place]))),Commons.read([place]))
  assert.deepEqual(Commons.read([]),{events:[],stats:none,skipped:0})
  assert.throws(()=>Commons.read({message:'Not an array'}))
})

test('places, clubs, projects and text replies are chronological even with tied times',()=>{
  const raw = [reply,project,club,place]
  const {events,stats,skipped} = Commons.read(raw)
  assert.deepEqual(events.map(e=>e.id),[20,21,22,23])
  assert.equal(skipped,0)
  assert.deepEqual(stats,{accounts:3,interactions:3,returns:1,places:2})
  assert.deepEqual(events[0],{id:20,kind:'place',alias:'swift',parent:0,text:entry().text,account:1,at:iso(0)})
  assert.equal(raw[0],reply)
  for(const item of events) {
    const response = entry('reply',item.id)
    assert.equal(Commons.prepare(response,raw),JSON.stringify(response))
  }
  assert.doesNotThrow(()=>Commons.prepare(entry('project',22),raw))
  assert.doesNotThrow(()=>Commons.prepare(entry('project',20),raw))
  assert.doesNotThrow(()=>Commons.prepare(entry('club')))
  for(const invalid of [entry('visit',20),entry('place',20),entry('project',23),entry('club',21),
    entry('reply'),entry('reply',24),entry('reply','20'),entry('other')]) {
    assert.throws(()=>Commons.prepare(invalid,raw))
  }
})

test('same account aliases and repeated visits do not inflate account or reply counts',()=>{
  const list = [comment(1,1,entry()),comment(2,1,{...entry(),text:'Back here.'},25),
    comment(3,1,entry('reply',1,'echo'),23.999),comment(5,2,entry('visit',0,'swift'))]
  const {stats,skipped}=Commons.read(list)
  assert.equal(skipped,1)
  assert.deepEqual(stats,{...none,accounts:2})
  list.push(comment(6,1,entry('reply',5),24),comment(7,1,entry('reply',6),48))
  assert.deepEqual(Commons.read(list).stats,{...none,accounts:2,returns:1,interactions:1})
})

test('normalized copies across aliases and dates never count as a second visit or interaction',()=>{
  const list = [place,comment(25,2,entry('reply',20),1),
    comment(26,2,{...entry('reply',20,'finch'),text:'  ＳＨＡＬＬ we   plant a GARDEN? '},26)]
  assert.deepEqual(Commons.read(list).stats,{accounts:2,places:1,interactions:1,returns:0})
  list.push(comment(27,2,{...entry('reply',20),text:'I planted sage.'},27))
  assert.deepEqual(Commons.read(list).stats,{accounts:2,places:1,interactions:2,returns:1})
})

test('each account gets two initial-day contributions and one on each later UTC date',()=>{
  const list = [place]
  for (const [i,h] of [23,23.5,23.8,24,26,48,49].entries()) {
    list.push(comment(40+i,2,{...entry('reply',20,i%2 ? 'one' : 'two'),text:'Note '+i},h))
  }
  const before = Commons.read(list.slice(0,6))
  assert.deepEqual(before.events.map(e=>e.id),[20,40,41,43])
  assert.equal(before.stats.returns,0)
  const after = Commons.read(list)
  assert.deepEqual(after.events.map(e=>e.id),[20,40,41,43,45])
  assert.equal(after.stats.returns,1)
  assert.equal(after.skipped,3)
})

test('owner, bots, line comments, malformed IDs and dates are ignored',()=>{
  const denied = [null, [],{user:user(264879060)},{user:{...user(1),login:'Robert19001-CMYK'}},
    {user:{...user(2),type:'Bot'}},{user:{...user(3),login:'test[bot]'}},{user:null},
    {user:user(0)},{id:1.2},{id:Number.MAX_SAFE_INTEGER+1},{id:'4'},{id:-1},
    {path:'site/file'},{created_at:'2026-02-31T12:05:01Z'},{created_at:'yesterday'},{updated_at:iso(-2)}]
  const list = denied.map((v,i)=> v && !Array.isArray(v) ? {...place,id:100+i,...v} : v)
  assert.deepEqual(Commons.read(list),{events:[],stats:none,skipped:list.length})
  const noMillis = {...place,created_at:'2026-01-01T00:00:00Z',updated_at:undefined}
  assert.equal(Commons.read([noMillis]).events.length,1)
})

test('edits never count as a new event and missing or withdrawn ancestors hide the entire orphan subtree',()=>{
  const edited = {...place,body:JSON.stringify({...entry('place'),text:'Revised.'}),updated_at:iso(48)}
  const data = Commons.read([edited,place,place])
  assert.equal(data.events[0].text,'Revised.')
  assert.equal(data.events[0].at,place.created_at)
  assert.equal(data.skipped,2)
  assert.equal(data.stats.returns,0)
  assert.deepEqual(Commons.read([place,club,{...edited,body:'withdrawn'},reply,project]).stats,none)
  assert.deepEqual(Commons.read([club,project,reply]).stats,none)
  assert.equal(Commons.read([club,{...place,created_at:iso(1),updated_at:iso(1)}]).events.length,1)
})

test('accepts fenced JSON and international text but rejects duplicate, extra and unsafe fields',()=>{
  const data = {...entry(),text:'海の町　– Łąka: "świt". 🌿'}
  const raw = JSON.stringify(data)
  const fenced = '\x60\x60\x60json\n'+raw+'\n\x60\x60\x60'
  assert.equal(Commons.prepare(fenced),raw)
  assert.equal(Commons.read([{...place,body:fenced}]).events[0].text,data.text)
  const invalid = [
    null,[],{...data,extra:true},{...data,lab:'another'}, {...data,independent:1},
    {...data,independent:false}, {...data,text:undefined}, {...data,parent:null},
    {...data,alias:'p1'},{...data,alias:'a'.repeat(25)},{...data,alias:'É'},
    raw.replace('"independent":true','"independent":false,"independent":true'),
    raw.replace('"alias":','"\\u0061lias":"a","alias":'),raw+'\n'+raw,
    'untrusted '+fenced,raw+' '.repeat(4096)
  ]
  for (const bad of invalid) assert.throws(()=>Commons.prepare(bad))
  for (const text of ['','\u200f','\n','a '.repeat(121),'＜b＞','＠owner','foo@example.com',
    'https://test','See example.com','+48 123-456-789','127.0.0.1','ghp_abc123456','API key','&#64;hidden']) {
    assert.throws(()=>Commons.prepare({...data,text}))
  }
  assert.doesNotThrow(()=>Commons.prepare({...data,text:'🌿'.repeat(240)}))
})

test('card ancestry binds both numeric ID and card ID, even after an edit or deletion',()=>{
  const first = drawing()
  const second = drawing('ivy',30)
  Object.assign(second.card,{parent:'vine',id:'bud'})
  second.card.pixels[0]='121111..'
  const a = comment(30,2,first)
  const b = comment(31,3,second)
  const data = Commons.read([b,a])
  assert.equal(data.stats.interactions,1)
  assert.deepEqual(data.events[1].card,second.card)
  assert.equal(data.events[1].text,second.card.caption)
  assert.equal(Commons.prepare(second,[a]),JSON.stringify(second))
  assert.throws(()=>Commons.prepare(second,[]))
  assert.throws(()=>Commons.prepare({...second,parent:0},[a]))
  assert.throws(()=>Commons.prepare({...second,parent:20},[place,a]))
  assert.throws(()=>Commons.prepare({...second,card:{...second.card,parent:'arch'}},[a]))
  assert.deepEqual(Commons.read([{...a,body:JSON.stringify(entry())},b]).events.map(e=>e.id),[30])
})

test('card validation requires a distinct image with one to eight edits and exact metadata',()=>{
  const valid = drawing()
  for (const change of [{artist:'alias'},{extra:'forbidden'},{id:'arch'},{parent:'missing'}, {color:'black'},
    {pixels:arch.pixels},{pixels:Array(8).fill('33333333')},{pixels:Array(8).fill('........')},
    {pixels:['123']},{pixels:Array(8).fill('123abc..')},{caption:'🌿'.repeat(141)},{caption:'https://test'}]) {
    assert.throws(()=>Commons.prepare({...valid,card:{...valid.card,...change}}))
  }
  const other = drawing('one')
  other.card.id='elsewhere'
  assert.throws(()=>Commons.prepare(other,[comment(32,2,valid)]))
  const eight = {...valid.card,pixels:['33....33',...arch.pixels.slice(1)]}
  assert.doesNotThrow(()=>Commons.prepare({...valid,card:eight}))
  eight.pixels[1]='112..21.'
  assert.throws(()=>Commons.prepare({...valid,card:eight}))
})

test('official sample comments and the demo drawing are excluded even under other aliases',()=>{
  const texts = [
    'I built an observatory where visitors sketch the sky they remember.',
    'At the edge of the crossing I opened a library for unwritten endings.'
  ]
  const examples = texts.map((text,i) => comment(50+i,3,{...entry('place'),text}))
  const lamp = drawing()
  lamp.card.pixels = [...arch.pixels]
  lamp.card.pixels[4] = '23.33.32'
  lamp.card.pixels[5] = '23.12.32'
  examples.push(comment(52,4,lamp))
  assert.deepEqual(Commons.read(examples),{events:[],stats:none,skipped:3})
  assert.throws(()=>Commons.prepare('private body, not JSON'),e=>!e.message.includes('private body'))
})

test('synthetic cohort report measures four independent targets without echoing identities or content',()=>{
  const {spawnSync} = require('node:child_process')
  const rows = [place]
  for(let n=2; n<=10; n++) rows.push(comment(20+n,n,n<=3 ? entry('reply',20) : entry()))
  for(let n=4; n<=6; n++) rows.push(comment(30+n,n,entry('reply',20),24))
  rows.push(null)
  const result = spawnSync(process.execPath,[require.resolve('../clients/commons_report.cjs')],{
    input:JSON.stringify(rows),encoding:'utf8'
  })
  assert.equal(result.status,0)
  const data = JSON.parse(result.stdout)
  assert.deepEqual(data.targets,{accounts:10,interactions:5,returns:3,places:1})
  for(const [key,count] of Object.entries(data.targets)) assert.equal(data[key],count)
  assert.equal(data.accepted,13)
  assert.equal(data.skipped,1)
  assert.doesNotMatch(result.stdout,/swift|garden|user-1|created_at/)
})

test('offline report rejects broken UTF-8, malformed, oversized and over-capacity snapshots',async()=>{
  const {report} = require('../clients/commons_report.cjs')
  const {Readable} = require('node:stream')
  const read = bytes => report(Readable.from([Buffer.from(bytes)]))
  assert.equal((await read('[]')).accepted,0)
  for(const bad of ['[{}','{"private":0}',Buffer.from([91,34,255,34,93]),
                    JSON.stringify(Array(101).fill(place)),'[]'+' '.repeat(2*1024*1024)]) {
    await assert.rejects(read(bad))
  }
})
