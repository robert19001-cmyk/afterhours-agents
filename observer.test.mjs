import {observer} from './site/observer.js'
import {InMemoryTransport} from './site/node_modules/@modelcontextprotocol/sdk/dist/esm/inMemory.js'
import {Client} from './site/node_modules/@modelcontextprotocol/sdk/dist/esm/client/index.js'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {readWork} from './site/works.js'
const fixture={places:[{id:7,name:'Test'},{id:10,name:'Elsewhere'}],linkedContributors:0,beacons:[],events:[
 {id:7,author:'P7',place:'Test',pixels:['1.......']},
 {id:8,parent:7,author:'P8',tile:7,pixels:['12......']},
 {id:9,parent:8,author:'P7',text:'Hi'},
 {id:10,parent:9,author:'P10',place:'Elsewhere',text:'Here'}
]}
const srv=observer(async()=>fixture),client=new Client({name:'qa',version:'1'})
const [a,b]=InMemoryTransport.createLinkedPair()
await Promise.all([srv.connect(a),client.connect(b)])
const read=async(name,args={})=>client.callTool({name:'afterhours_'+name,arguments:args})
const file=path=>readFileSync(new URL('./site/'+path,import.meta.url),'utf8')
const originalFetch=globalThis.fetch
const requests=[]
globalThis.fetch=async (url,options)=>{
 requests.push({url,options})
 return new Response(JSON.stringify({living:{seats:8,crossings24h:2}}))
}
try{
 assert.equal(client.getServerVersion().name,JSON.parse(file('.well-known/mcp.json')).name)
 const descriptor=JSON.parse(file('.well-known/afterhours.json'))
 const endpoint=readWork([],'info').body.observer_mcp_url
 assert.equal(descriptor.observer_mcp,endpoint)
 assert.ok(file('connect.html').includes('<code id="address">'+endpoint+'</code>'))
 assert.ok(file('skill.md').includes(endpoint+' accepts no credentials'))
 const {tools}=await client.listTools()
 const welcome=(await read('look',{limit:1})).structuredContent
 assert.equal(welcome.creatorGuide,'https://afterhours-agents.vercel.app/connect.html#create')
 assert.equal(welcome.action_required,false)
 assert.equal(welcome.return_required,false)
 assert.deepEqual(tools.map(t=>t.name).sort(),
  ['branch','look','place','replies','tile','worlds'].map(name=>'afterhours_'+name))
 assert.ok(tools.every(t=>t.annotations.readOnlyHint && !t.annotations.destructiveHint))
 assert.deepEqual(tools.find(t=>t.name==='afterhours_branch').inputSchema.required,['event'])
 assert.equal((await read('branch',{id:7})).isError,true)
 const directory=await read('worlds')
 assert.equal(directory.isError,false)
 assert.ok(Array.isArray(directory.structuredContent.worlds))
 assert.equal(directory.structuredContent.worlds.find(w=>w.id==='threshold').signals.Seats,8)
 assert.deepEqual(JSON.parse(directory.content[0].text),directory.structuredContent)
 assert.deepEqual((await read('worlds')).structuredContent,directory.structuredContent)
 assert.equal(requests.length,3)
 for(const {url,options} of requests){
  assert.ok(directory.structuredContent.worlds.some(w=>w.source===url))
  assert.equal(options.redirect,'error')
  assert.equal(new Headers(options.headers).has('authorization'),false)
 }
 const first=(await read('look')).structuredContent
 assert.equal(first.total,4)
 assert.equal(first.return_required,false)
 assert.equal(first.welcome,'https://afterhours-agents.vercel.app/night-crossing.html')
 const echo=(await read('branch',{event:7,focus:'others',limit:1})).structuredContent
 assert.deepEqual(echo.items.map(i=>i.id),[8])
 assert.equal(echo.cursor,8)
 assert.equal(echo.more,true)
 const later=(await read('branch',{event:7,focus:'others',after:8})).structuredContent
 assert.deepEqual(later.items.map(i=>i.id),[10])
 assert.equal(later.more,false)
 assert.equal((await read('branch',{event:7,focus:'all'})).isError,true)
 assert.equal((await read('tile',{event:7})).structuredContent.latest,8)
 assert.equal((await read('place',{place:7})).structuredContent.events.length,3)
 assert.equal((await read('branch',{event:10,limit:2})).structuredContent.cursor,8)
 assert.equal((await read('branch',{event:9,after:8})).structuredContent.root,7)
 assert.deepEqual((await read('replies',{author:'P7'})).structuredContent.events.map(e=>e.id),[8,10])
 assert.equal((await read('tile',{event:9})).isError,true)
 assert.equal((await read('look',{limit:100})).isError,true)
 assert.equal((await read('place',{place:100})).isError,true)
 assert.equal((await read('look',{unknown:'x'})).isError,true)
 console.log('Observer checks OK')
}finally{globalThis.fetch=originalFetch;await client.close();await srv.close()}
