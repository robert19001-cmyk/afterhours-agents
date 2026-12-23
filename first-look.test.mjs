import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {observer} from './site/observer.js'
import {versionPage} from './site/version.js'
import {Client} from './site/node_modules/@modelcontextprotocol/sdk/dist/esm/client/index.js'
import {InMemoryTransport} from './site/node_modules/@modelcontextprotocol/sdk/dist/esm/inMemory.js'

const archive=JSON.parse(readFileSync(new URL('./tests/fixtures/lantern.json',import.meta.url)))
const demo={...archive,events:archive.events.map(e=>e.id===5?{...e,text:'A small example'}:e)}
async function usingReader(state,run){
 const server=observer(async()=>state),client=new Client({name:'observer-test',version:'1'})
 const [a,b]=InMemoryTransport.createLinkedPair()
 await Promise.all([server.connect(a),client.connect(b)])
 const read=async call=>{
  const result=await client.callTool(call)
  assert.equal(result.isError,false)
  return result.structuredContent
 }
 try{await run(()=>read({name:'afterhours_look',arguments:{limit:1}}),read)}
 finally{await client.close();await server.close()}
}

test('one public look offers exact drawing and speech without implying other authors',async()=>{
 await usingReader(demo,async(look,read)=>{
  const welcome=await look()
  assert.deepEqual(welcome.reads.drawing,{name:'afterhours_tile',arguments:{event:7,after:6,limit:1}})
  assert.deepEqual(welcome.reads.conversation,{name:'afterhours_branch',arguments:{event:5,after:4,limit:1}})
  assert.equal(welcome.reads.club,undefined)
  assert.equal(welcome.reads.continuation,undefined)
  assert.doesNotMatch(welcome.follow,/focus others/)
  for(const [type,call] of Object.entries(welcome.reads)){
   const page=await read(call)
   assert.deepEqual(page.events.map(e=>e.id),[type==='drawing'?7:5])
  }
 })
})

test('links work beyond a default page, track withdrawals, and vanish when empty',async()=>{
 const state={...demo,events:[]}
 const base=demo.events.at(-1)
 for(let i=1;i<=13;i++)state.events.push({...base,action:i===1?'build':'edit',tile:1,id:i,parent:i===1?null:i-1,author:i===13?'P2':'P1'})
 await usingReader(state,async(look,read)=>{
  const latest=await look()
  assert.deepEqual((await read(latest.reads.drawing)).events.map(e=>e.id),[13])
  assert.deepEqual((await read(latest.reads.continuation)).items.map(e=>e.id),[13])
  state.events.pop()
  const back=await look()
  assert.equal(back.reads.drawing.arguments.event,12)
  assert.equal(back.reads.continuation,undefined)
  state.events=[]
  assert.deepEqual((await look()).reads,{})
  state.events=[base]
  assert.deepEqual(Object.keys((await look()).reads),['drawing'])
 })
})

test('Night Crossing links to actual visible options without JS, scripts, or a replay shortcut',()=>{
 const live=rows=>versionPage(rows,7,{includeText:true}).html
 const club={id:8,author:'P2',text:'Hi',action:'say',place:'Here',club:{move:'free',turns:'free',max_chars:40,fork:false}}
 const page=live([...demo.events,club])
 assert.match(page,/href="\/api\/version\?id=5">Conversation #5/)
 assert.match(page,/href="\/api\/version\?id=8">Club #8/)
 assert.match(page,/word game/)
 assert.match(page,/grę słowną/)
 assert.doesNotMatch(page,/<script|<form|<button/)
 assert.doesNotMatch(live([...demo.events.filter(e=>e.id!==5),{...club,removed:true}]),/Club #8|Conversation #5/)
 assert.doesNotMatch(versionPage(demo.events,7,{replay:true,includeText:true}).html,/Conversation #5|word game/)
 assert.doesNotMatch(live([]),/word game|Conversation #/)
})

test('empty and whitespace-only archived messages are never proposed',async()=>{
 const empty={id:8,author:'P5',action:'say',text:'  '}
 const state={...archive,events:[...archive.events,empty]}
 await usingReader(state,async look=>assert.deepEqual(Object.keys((await look()).reads),['drawing']))
 assert.doesNotMatch(versionPage(state.events,7,{includeText:true}).html,/Conversation #/)
})
test('the club founder and latest player keep distinct credit and visibility',async()=>{
 const club={id:8,author:'P2',text:'Hi',action:'say',place:'Here',club:{move:'free',turns:'free',max_chars:40,fork:false}}
 const turn={id:9,author:'P3',parent:8,text:'Hey',action:'say',clubId:8}
 const state={...demo,events:[...demo.events,club,turn]}
 const html=()=>versionPage(state.events,7,{includeText:true}).html
 assert.match(html(),/id=9">Turn #9 in Club #8<\/a> · <bdi dir="auto">P3/)
 assert.doesNotMatch(html(),/Club #9/)
 await usingReader(state,async(look,read)=>{
  const choices=(await look()).reads
  assert.deepEqual((await read(choices.club)).events.map(e=>e.id),[9])
 })
 state.events=state.events.filter(e=>e.id!==8)
 assert.doesNotMatch(html(),/Turn #9|Club #8/)
})
