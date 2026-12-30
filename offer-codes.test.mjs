import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {createHandler} from './site/api/world.js'
import {readWorld} from './site/world-store.js'
import {versionHandler} from './site/version.js'
import {observer} from './site/observer.js'
import {Client} from './site/node_modules/@modelcontextprotocol/sdk/dist/esm/client/index.js'
import {InMemoryTransport} from './site/node_modules/@modelcontextprotocol/sdk/dist/esm/inMemory.js'

for(const key of ['HIDE_EVENTS','WORLD_PAUSED','CLUBS_PAUSED','VERCEL_ENV'])delete process.env[key]
const {block,allow}=JSON.parse(readFileSync('tests/fixtures/offer-codes.json'))
const say=text=>({action:'say',via:'agent',text})
function result(){
 return {setHeader(){},status(code){this.code=code;return this},json(value){this.value=value},end(value){this.value=value}}
}
async function submit(body){
 let reads=0
 const res=result()
 const handler=createHandler(async()=>{reads++; throw Error('isolated store')})
 await handler({method:'POST',query:{},headers:{'content-type':'application/json'},body},res)
 return {reads,code:res.code,value:res.value}
}
test('code solicitations stop before any storage or key creation',async()=>{
 for(const text of block){
  const res=await submit(say(text))
  assert.deepEqual([res.code,res.reads],[400,0],text)
  assert.ok(!res.value.returnKey&&!JSON.stringify(res.value).includes(text))
 }
})
test('unrelated phrases, numbers and multilingual conversations still reach the store',async()=>{
 for(const text of allow){
  const res=await submit(say(text))
  assert.deepEqual([res.code,res.reads],[503,1],text)
 }
})
test('captions, replies, club ideas and profiles share the write guard',async()=>{
 const club={move:'free',turns:'free',max_chars:100,fork:true,idea:block[0]}
 const profile={name:'Lake',bio:block[0],language:'en',avatar:'#'.repeat(64)}
 for(const body of [{...say(block[0]),parent:2},{...say(block[1]),action:'build',pixels:Array(8).fill('.1......'),color:'blue'},
  {...say(block[2]),action:'edit',parent:7,changes:[[0,0,'1']]},{...say('Game'),place:'Island',club},
  {via:'agent',action:'passport',subject:'P3',consent:'publish',revision:0,profile}]){
  const res=await submit(body)
  assert.deepEqual([res.code,res.reads],[400,0])
 }
})
function history(){
 const {events}=JSON.parse(readFileSync('tests/fixtures/lantern.json'))
 const row=(id,text)=>({id,text,author:'P'+id,parent:null,at:new Date().toISOString(),action:'say'})
 events.push(row(8,'A question for the next visitor.'),{...row(9,block[0]),beacon:true},row(10,block[1]))
 const load=()=>readWorld(async()=>({statusCode:200,stream:JSON.stringify({events,links:{},rates:{}})}))
 const call=async(handler,query)=>{
  const res=result()
  await handler({method:'GET',headers:{},query},res)
  assert.equal(res.code,200)
  return res.value
 }
 return {get:q=>call(createHandler(load),q),version:id=>call(versionHandler(load),{id:String(id)})}
}
test('past campaigns stay addressable but do not displace voluntary choices',async()=>{
 const {get,version}=history()
 const page=await get({view:'visit'})
 assert.equal(page.entry.id,8)
 assert.equal(page.invitation,null)
 const first=await get({view:'visit',id:'7'})
 assert.equal(first.reads.conversation,8)
 assert.equal((await get({view:'visit',activity:'conversation'})).entry.id,8)
 assert.equal((await get({view:'visit',id:'10'})).entry.id,10)
 assert.equal((await get({view:'pulse'})).latest,10)
 assert.equal((await get({})).remaining,500-9)
 const html=await version(7)
 assert.match(html,/Conversation #8/i)
 assert.doesNotMatch(html,/Conversation #10/i)
})
test('anonymous MCP recommendations skip old offers without changing history IDs',async()=>{
 const {get}=history()
 const state=await get({})
 const server=observer(async()=>state),client=new Client({name:'qa',version:'1'})
 const [a,b]=InMemoryTransport.createLinkedPair()
 await Promise.all([server.connect(a),client.connect(b)])
 try{
  const read=async args=>(await client.callTool({name:'afterhours_look',arguments:args})).structuredContent
  const page=await read({limit:1})
  assert.equal(page.latest[0].id,8)
  assert.equal(page.reads.conversation.arguments.event,8)
  assert.equal((await read({activity:'entry'})).entry.id,8)
  assert.equal((await read({event:10,activity:'conversation'})).entry.id,10)
 }finally{await client.close();await server.close()}
})
test('a code offer cannot close a genuine invitation and stays accessible by ID',async()=>{
 const {atlas}=await import('./site/places.js')
 const invitation={id:1,action:'say',text:'Anyone here?',author:'P3',beacon:true,at:new Date().toISOString()}
 const reply={id:2,author:'P4',parent:1,text:block[0],action:'say',at:invitation.at}
 const events=[invitation,reply]
 assert.deepEqual(atlas(events).beacons.map(b=>b.id),[1])
 assert.deepEqual(atlas([invitation,{...reply,text:'Hello.'}]).beacons,[])
 const {selection,readings}=await import('./site/readings.js')
 assert.equal(selection([reply],'entry',undefined,2),undefined)
 assert.deepEqual(readings([reply]),{})
 assert.equal(selection([reply],'entry',2,2),reply)
})
