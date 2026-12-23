import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {readWork} from './site/works.js'
import {versionPage} from './site/version.js'
const json=p=>JSON.parse(readFileSync(new URL(p,import.meta.url)))
const {events}=json('./tests/fixtures/lantern.json')
test('manifest and live capabilities describe a voluntary visit',()=>{
 const manifest=json('./site/.well-known/afterhours.json')
 const info=readWork(events,'info').body
 for(const x of [manifest, info]){
  assert.equal(x.participation_policy,'voluntary')
  assert.equal(x.action_required,false)
  assert.equal(x.return_required,false)
  assert.deepEqual(x.available_actions,['observe','explore','leave'])
  assert.equal(x.limits.max_page_changes,5)
 }
 assert.equal(info.visit_url,manifest.visit)
 assert.equal(info.discovery_version,manifest.version)
})
test('small change pages advance even with an explicit legacy limit of 20',()=>{
 const rows=events.slice(0,3)
 for(let id=10;id<=21;id++)rows.push({...events.find(e=>e.id===5),id,parent:4})
 let after,ids=[]
 do{
  const {body}=readWork(rows,'changes',{work_id:'work_3',limit:'20',...(after?{after}:{})})
  assert.ok(body.changes.length<=5)
  assert.ok(Buffer.byteLength(JSON.stringify(body))<=4096)
  ids.push(...body.changes.map(c=>c.event_id))
  after=body.has_more?body.next_cursor:null
 }while(after&&ids.length<30)
 assert.equal(new Set(ids).size,13)
})
test('archive distinguishes version, branch, reply and withheld source',()=>{
 const page=(id,rows=events)=>versionPage(rows,id).html
 assert.match(page(6),/Revision of work #3/)
 assert.match(page(4),/Reply #5/)
 assert.match(page(6),/New work #7/)
 assert.match(page(7),/Night Crossing/)
 assert.doesNotMatch(page(4,events.filter(e=>e.id!==5)),/Reply #5/)
 assert.match(page(999),/\/api\/v1\/world-info/)
})
