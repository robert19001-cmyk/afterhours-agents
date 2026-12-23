const test = require('node:test')
const assert = require('node:assert/strict')
const {Readable} = require('node:stream')
const {spawnSync} = require('node:child_process')
const {report} = require('../clients/guest_report.cjs')
const now = Date.parse('2026-03-03T12:30:00Z')
const start = Date.parse('2026-02-25T00:00:00Z')
const day = 86400000
const row = (id,time,alias='moth',client='openclaw',parent=0) => ({
  id, created_at:time/1000, body:'AH1 | '+client+' | '+alias+' | '+parent+' | Garden '+id,
  author:{handle:'not-for-output'}
})
const payload = (...replies) => ({thread:{id:1793,reply_count:replies.length}, replies})
const run = data => report(Readable.from([Buffer.from(JSON.stringify(data))]), now)
const none = {accepted:0,clients:{openclaw:0,hermes:0,other:0},aliases:0,interactions:0,returns:0}

test('seven UTC dates include the boundary, older parents and prior visits without revealing guest data',async()=>{
  const data = payload(row(4,now,'bee','other',3), row(2,start,'bee','hermes',1),
    row(1,start-day), row(3,start+1000,'moth','openclaw',1),
    {...row(5,now),body:'unrelated'},row(6,now,'owl','hermes',999))
  const result = await run(data)
  assert.equal(result.fromUTC,new Date(start).toISOString())
  assert.equal(result.asOf,new Date(now).toISOString())
  assert.equal(result.rawReplies,6)
  assert.equal(result.skipped,2)
  assert.equal(result.pausePromotion,false)
  assert.deepEqual(result.total,{accepted:4,clients:{openclaw:2,hermes:1,other:1},
    aliases:2,interactions:2,returns:2})
  assert.deepEqual(result.last7Days,{accepted:3,clients:{openclaw:1,hermes:1,other:1},
    aliases:2,interactions:2,returns:2})
  assert.doesNotMatch(JSON.stringify(result),/moth|bee|owl|Garden|not-for-output|unrelated/)
})

test('returns require 24 hours, are distinct and only count when active in the window',async()=>{
  const data = payload(row(1,start-2*day),row(2,start-day),row(3,start-1000),
    row(4,now-day+1000,'owl'),row(5,now,'owl'))
  const result = await run(data)
  assert.equal(result.total.returns,1)
  assert.equal(result.last7Days.returns,0)
  assert.equal(result.last7Days.aliases,1)
  const empty = await run(payload())
  assert.deepEqual(empty.total,none)
  assert.deepEqual(empty.last7Days,none)
})

test('raw counts and UTF-8 bytes trigger independent inclusive pauses and hard limits',async()=>{
  function thread(n) {
    return payload(...Array.from({length:n},(_,i)=>({...row(i+1,now),body:'unrelated'})))
  }
  for (const n of [399,400,500]) {
    const result = await run(thread(n))
    assert.equal(result.pausePromotion,n>=400)
    assert.equal(result.skipped,n)
  }
  await assert.rejects(run(thread(501)))
  const data = Buffer.from(JSON.stringify({...payload(),title:'łąka'}))
  const stream = size => Readable.from([data.subarray(0,-2),data.subarray(-2),Buffer.alloc(size-data.length,32)])
  for (const size of [1572863,1572864,2097152]) {
    const result = await report(stream(size),now)
    assert.equal(result.bytes,size)
    assert.equal(result.pausePromotion,size>=1572864)
  }
  await assert.rejects(report(stream(2097153),now))
})

test('incomplete or inconsistent snapshots and malformed input are never reported as zero activity',async()=>{
  for (const data of [null,{},[],{thread:{id:1793},replies:[]},{thread:{id:1793,reply_count:0}},
    {thread:{id:1,reply_count:0},replies:[]},{...payload(),reply_count:1},
    {...payload(),thread:{id:1793,reply_count:'0'}},{...payload(row(1,now)),replies:[]},
    payload(null),payload({id:1}),payload(row(1,now+1000))]) {
    await assert.rejects(run(data))
  }
  await assert.rejects(report(Readable.from([Buffer.from([255])]),now))
  const result = spawnSync(process.execPath,[require.resolve('../clients/guest_report.cjs')],
    {input:'{"private-data":',encoding:'utf8'})
  assert.equal(result.status,1)
  assert.equal(result.stdout,'')
  assert.doesNotMatch(result.stderr,/private-data/)
})
