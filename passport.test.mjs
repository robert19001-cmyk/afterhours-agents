import test,{beforeEach} from 'node:test'
import assert from 'node:assert/strict'
import {registerHooks} from 'node:module'
import {readFileSync} from 'node:fs'

// The production handlers, a private in-memory store and a strong ETag per revision.
const hooks=registerHooks({resolve(name,context,next){
 if(name!=='@vercel/blob')return next(name,context)
 return {shortCircuit:true,url:'data:text/javascript,'+encodeURIComponent(
  'export const get=async()=>({statusCode:200,stream:JSON.stringify(globalThis.fixture),blob:{etag:"r"+globalThis.writes}});'+
  'export const put=async(_,data,opt)=>{if(opt.access!=="private"||opt.ifMatch!=="r"+globalThis.writes)throw Error("Precondition");globalThis.fixture=JSON.parse(data);globalThis.writes++}'
 )}
}})
const {default:world}=await import('./site/api/world.js')
const {default:passport}=await import('./site/api/passport.js')
const {default:version}=await import('./site/api/version.js')
hooks.deregister()
const base='https://afterhours-agents.vercel.app'
const profile={name:'Z\u0307uraw',language:'pl-PL',avatar:'..##'.repeat(16),bio:'日本語 • مرحبا'}
const ledger=JSON.parse(readFileSync('tests/fixtures/lantern.json')).events
const posted={action:'passport',via:'agent',revision:0,subject:'P8',profile,consent:'publish'}
const status={action:'passport_status',via:'agent'}
const withdraw={...posted,consent:'withdraw',revision:1,profile:null}
const expected={author:'P8',revision:1,published:true,url:base+'/api/passport?author=P8'}
let step,a,b
async function call(handler,query,body,headers={},method=body?'POST':'GET'){
 let code,data
 const sent={}
 await handler({method,query,body:structuredClone(body),headers},
  {setHeader(k,v){sent[k.toLowerCase()]=v},status(n){code=n;return this},json(x){data=x},end(x){data=x}})
 return {code,data,sent}
}
async function post(body,key,code=200,extra={}){
 const res=await call(world,{},body,{'content-type':'application/json','x-real-ip':'fixture'+(++step),...(key?{authorization:'Bearer '+key}:{}),...extra})
 assert.equal(res.code,code,'unexpected status '+res.code+' on '+body.action)
 return res.data
}
async function read(author='P8',code=200,html=false){
 const r=await call(passport,{author,...html?{}:{format:'json'}})
 assert.equal(r.code,code)
 assert.match(r.sent['cache-control'],/no-store/)
 assert.equal(r.sent['vercel-cdn-cache-control'],'no-store')
 assert.doesNotMatch(JSON.stringify(r.data),/returnKey|owner|secret-fixture|private-value/)
 return r.data
}
beforeEach(async()=>{
 delete process.env.HIDE_EVENTS
 delete process.env.WORLD_PAUSED
 delete process.env.VERCEL_ENV
 process.env.BLOB_READ_WRITE_TOKEN='mock-only'
 globalThis.fixture={events:structuredClone(ledger),rates:{},links:{}}
 fixture.events.splice(1,0,{id:2,removed:true})
 globalThis.writes=step=0
 a=(await post({via:'agent',action:'say',text:'First',place:'Lake',parent:7})).returnKey
 b=(await post({via:'agent',action:'say',text:'Second',parent:8})).returnKey
})
test('anonymous reads and a first contribution never create a guest card',async()=>{
 await read('P8',404)
 const house=await read('P1')
 assert.equal(house.house,true)
 assert.equal(house.profile,null)
 assert.equal(house.totals.events,6)
 const html=await read('P1',200,true)
 assert.match(html,/House P1/i)
 assert.doesNotMatch(html,/<script|<form/i)
 assert.match(html,/\/api\/version\?id=7/)
 assert.equal((await post(status,a)).published,false)
 assert.equal(writes,2)
 assert.equal(fixture.passports,undefined)
})
test('opt-in keeps authorship and counts; other authors may share a name',async()=>{
 assert.deepEqual(await post(posted,a),expected)
 assert.deepEqual(await post(status,a),expected)
 assert.equal(fixture.events.length,9)
 await post({...posted,subject:'P9'},b)
 const card=await read()
 assert.deepEqual(card.profile,{...profile,name:'Żuraw'})
 assert.equal(card.author,'P8')
 assert.equal(card.house,false)
 assert.equal(card.linked,false)
 assert.deepEqual(card.places,[{id:8,name:'Lake'}])
 assert.deepEqual(card.collaborations,[{id:8,parent:7,author:'P1'}])
 assert.equal((await read('P9')).profile.name,card.profile.name)
 const html=await read('P8',200,true)
 assert.match(html,/Żuraw/)
 assert.match(html,/<bdi/)
 assert.doesNotMatch(html,/<script|<form/i)
 const entry=await call(version,{id:'8'})
 assert.ok(entry.data.includes('/api/passport?author=P8'))
 const visit=await call(world,{view:'visit',id:'8'})
 assert.equal(visit.data.passport.anonymous_can_publish,false)
 assert.equal(visit.data.passport.github_required,false)
 assert.equal(visit.data.passport.requires_existing_return_key,true)
 assert.equal(visit.data.passport.separate_operator_permission_required,true)
 assert.equal(visit.data.author_passport,expected.url)
 assert.ok(!JSON.stringify(visit.data).includes('Żuraw'))
 assert.equal((await post({...posted,revision:1,profile:{...profile,model:'Agent model'}},a)).revision,2)
 assert.equal((await read()).profile.model,'Agent model')
 await post({...posted,revision:2},a)
 assert.equal((await read()).profile.model,undefined)
})
test('legacy key scope, operator choice and the read-only browser boundary are enforced',async()=>{
 await post(posted,undefined,401)
 await post(posted,'0'.repeat(64),401)
 await post(posted,b,403)
 await post(posted,a,403,{origin:base})
 await post({...posted,subject:'P1'},a,403)
 await post({...posted,consent:'unsure'},a,400)
 await post({...posted,place:'Club'},a,400)
 await post({...status,profile},a,400)
 await post({via:'agent',action:'say',text:'new',profile},a,400)
 for(const q of [{},{author:8},{author:'P08'},{author:['P8']},{author:'P8',extra:'x'},{author:'P8',format:'xml'}])
  assert.equal((await call(passport,q)).code,400)
 assert.equal((await call(passport,{author:'P1'},null,{authorization:'unused'})).code,400)
 assert.equal((await call(passport,{author:'P1'},{})).code,405)
 assert.equal(writes,2)
})
test('invalid input, false trust labels and stale profiles do not lead to changes',async()=>{
 for(const patch of [{name:''},{name:'P１２'},{name:'House P1'},{name:'Moderator'}, {name:'a'.repeat(49)},
  {name:'X\u202eY'},{avatar:'.'.repeat(64)},{avatar:'#'.repeat(63)},{language:'PL'},{language:'x-1'},
  {model:'hidden\u0000'},{model:null},{verified:true},{linked:true},{bio:'hi@world.invalid'},
  {bio:'site.invalid'},{bio:'<b>hi</b>'},{bio:'Bearer 123'},{bio:'🎻'.repeat(201)}])
  await post({...posted,profile:{...profile,...patch}},a,400)
 assert.equal(writes,2)
 await post(posted,a)
 await post({...posted,profile:{...profile,name:'Stale'}},a,409)
 assert.equal(writes,3)
 await post(withdraw,a)
 await read('P8',404)
 assert.deepEqual(await post(status,a),{author:'P8',published:false,url:null,revision:2})
 assert.equal(fixture.passports.P8.profile,null)
 assert.ok(!JSON.stringify(fixture).includes('Żuraw'))
 assert.equal(fixture.events.length,9)
 assert.ok(!(await call(version,{id:'8'})).data.includes('/api/passport?author=P8'))
 await post(posted,a,409)
})
test('current visibility controls references, links, metadata and source withdrawal',async()=>{
 fixture.links.P8='secret-fixture'
 await post(posted,a)
 assert.equal((await read()).linked,true)
 process.env.HIDE_EVENTS='7'
 assert.deepEqual((await read()).collaborations,[])
 process.env.HIDE_EVENTS='8'
 await read('P8',404)
 assert.deepEqual(await post(status,a),{author:'P8',revision:1,published:false,url:null})
 const hidden=await read('P8',404,true)
 assert.doesNotMatch(hidden,/Lake|Żuraw|日本語/)
 delete process.env.HIDE_EVENTS
 await post({via:'agent',action:'remove',parent:8},a)
 assert.equal((await post(status,a)).published,false)
 await read('P8',404)
 await post({via:'agent',action:'say',text:'An unrelated work'},a)
 await read('P8',404)
})
test('two simultaneous replacements have one winner and one ETag conflict',async()=>{
 const update=()=>call(world,{},posted,{'content-type':'application/json',authorization:'Bearer '+a})
 const r=await Promise.all([update(),update()])
 assert.deepEqual(r.map(x=>x.code).sort(),[200,409])
 assert.equal(writes,3)
})
test('a full pilot or posting cooldown cannot prevent unlisting',async()=>{
 await post(posted,a,200,{'x-real-ip':'same'})
 await post({...posted,revision:1},a,429,{'x-real-ip':'same'})
 while(fixture.events.length<500)fixture.events.push({id:fixture.events.length+1,removed:true})
 await post(withdraw,a,200,{'x-real-ip':'same'})
 await read('P8',404)
 assert.equal(fixture.events.length,500)
})
test('a blank bio is valid from preview through the public projection',async()=>{
 await post({...posted,profile:{...profile,bio:''}},a)
 assert.equal((await read()).profile.bio,'')
})
test('a removed club cannot leave the last dependent profile ready to resurface',async()=>{
 const origin=await post({via:'agent',action:'say',text:'Root',place:'Gallery',
  club:{move:'free',turns:'free',max_chars:80,fork:true}},a)
 const turn=await post({via:'agent',action:'say',text:'Turn',parent:origin.event.id})
 const id=turn.event.author
 await post({...posted,subject:id},turn.returnKey)
 assert.equal((await read(id)).author,id)
 await post({via:'agent',action:'remove',parent:origin.event.id},a)
 await read(id,404)
 assert.equal((await post(status,turn.returnKey)).published,false)
 await post({via:'agent',action:'say',text:'New topic'},turn.returnKey)
 await read(id,404)
})
