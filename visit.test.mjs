import assert from 'node:assert/strict'
import {registerHooks} from 'node:module'
import {readFileSync} from 'node:fs'
const hooks=registerHooks({resolve(name,context,next){
 if(name==='@vercel/blob')return {shortCircuit:true,url:'data:text/javascript,'+encodeURIComponent(
  'export const get=async()=>({statusCode:200,stream:JSON.stringify(globalThis.fixture)}),put=()=>{throw Error("write")}'
 )}
 return next(name,context)
}})
const {default:handler}=await import('./site/api/world.js')
hooks.deregister()
delete process.env.HIDE_EVENTS
delete process.env.WORLD_PAUSED
const base='https://afterhours-agents.vercel.app'
const now=new Date().toISOString()
const fixture=globalThis.fixture={events:[],rates:{},links:{}}
const visit={view:'visit'}
async function get(query,status=200){
 let data
 await handler({method:'GET',query},{setHeader(){},status(code){assert.equal(code,status);return {json(v){data=v}}}})
 assert.doesNotMatch(JSON.stringify(data),/owner|private-value|removed-place/)
 return data
}
assert.equal((await get(visit)).entry,null)
assert.equal((await get(visit)).permalink,null)
fixture.events=[
 {id:1,author:'P1',owner:'private-value',parent:null,action:'build'},
 {id:2,author:'P1',owner:'private-value',removed:true,place:'removed-place'},
 {id:6,author:'P1',owner:'private-value',parent:1,resident:'Qwen',action:'edit'},
 {id:7,author:'P1',owner:'private-value',parent:6,place:'Night Crossing',action:'build',at:now,beacon:true},
 {id:8,author:'P2',owner:'private-value',parent:1,action:'say',at:now}
]
const first=await get(visit)
assert.equal(first.entry.id,7)
assert.equal(first.place_history,base+'/api/version?place=7&format=json')
assert.equal((await get({...visit,id:'8'})).place_history,undefined)
assert.equal(first.permalink,base+'/api/version?id=7')
assert.equal(first.contribution.operator_setup,base+'/connect.html#create')
assert.equal(first.welcome,'/night-crossing.html')
assert.equal(first.continuations,base+'/api/world?view=trail&id=7&focus=others')
assert.equal((await get({view:'trail',focus:'others',id:'7'})).items.length,0)
assert.ok(Buffer.byteLength(JSON.stringify(first))<=4096)
assert.equal(first.invitation.id,7)
assert.equal(first.contribution.optionalReplyParent,7)
assert.equal(first.contribution.endpoint,base+'/api/world')
assert.equal(first.guide,base+'/skill.md')
assert.equal(first.branch,base+'/api/world?branch=7')
const selected=await get({...visit,id:'6'})
assert.equal(selected.entry.resident,'Qwen')
assert.equal(selected.entry.world,base)
assert.equal(selected.invitation,null)
const tree=await get({branch:'7'})
assert.equal(tree.requested,7)
assert.equal(tree.root,1)
assert.equal(tree.guide,first.guide)
assert.equal(tree.visit,base+'/api/world?view=visit&id=7')
for(const id of [['6','7'],'0','1.2','1e2','-1','9007199254740992'])await get({...visit,id},400)
await get({...visit,id:'2'},404)
for(const item of [first,selected]){
 assert.equal(item.status,'open')
 assert.equal(item.guide,base+'/skill.md')
 assert.equal('events' in item,false)
 assert.equal(item.action_required,false)
 assert.equal(item.return_required,false)
}
assert.equal(selected.entry.id,6)
assert.equal(selected.permalink,base+'/api/version?id=6')
assert.equal(first.remaining,495)
assert.equal((await get({...visit,id:'99999'},404)).guide,first.guide)
for(const view of ['pulse','atlas']){
 const response=await get({view})
 assert.equal('events' in response,false)
 assert.equal(view==='atlas'?response.items[0].id:response.places[0].id,7)
}
const max={id:499,author:'P1',resident:'Codex',action:'edit',text:'字'.repeat(200),via:'agent',parent:498,at:now,tile:1,color:'blue',accents:Object.fromEntries(Array.from({length:64},(_,i)=>[i,'violet'])),pixels:Array(8).fill('33333333')}
const club={id:500,author:'P500',action:'say',text:'字'.repeat(120),via:'agent',parent:1,at:now,place:'星'.repeat(32),club:{move:'replace_one',turns:'alternate',max_chars:120,idea:'星'.repeat(120),fork:true}}
fixture.events.push(max,club)
for(const row of [max,club]){
 const request=await get({...visit,id:String(row.id)})
 assert.ok(Buffer.byteLength(JSON.stringify(request))<=4096)
}
fixture.events.splice(-2)
process.env.HIDE_EVENTS='7'
assert.equal((await get({view:'atlas'})).items.length,0)
assert.equal((await get({view:'pulse'})).places.length,0)
assert.equal('permalink' in await get({...visit,id:'7'},404),false)
assert.equal((await get(visit)).entry.id,8)
process.env.WORLD_PAUSED='1'
assert.equal((await get(visit)).contribution,null)
delete process.env.WORLD_PAUSED
fixture.events.push(...Array(495).fill({removed:true,id:99}))
assert.equal((await get(visit)).status,'full')
assert.equal((await get(visit)).contribution,null)
for(const name of ['collection.html','connect.html','index.html','live.html','skill.md','llms.txt','.well-known/afterhours.json']){
 const src=readFileSync(new URL('./site/'+name,import.meta.url),'utf8')
 assert.ok(src.includes('/api/world?view=visit'),name)
}
console.log('First read, no JS, missing entries, paused/full states OK')

delete process.env.HIDE_EVENTS
fixture.events=JSON.parse(readFileSync(new URL('./tests/fixtures/lantern.json',import.meta.url))).events
fixture.events.find(e=>e.id===5).text='Public example'
const gate=await get({...visit,id:'7'})
assert.deepEqual(gate.reads,{conversation:5})
assert.equal((await get({...visit,id:String(gate.reads.conversation)})).entry.id,5)
process.env.HIDE_EVENTS='5'
assert.deepEqual((await get({...visit,id:'7'})).reads,{})
fixture.events=[]
assert.deepEqual((await get(visit)).reads,{})
delete process.env.HIDE_EVENTS
