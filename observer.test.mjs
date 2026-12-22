import {observer} from './site/observer.js'
import {InMemoryTransport} from './site/node_modules/@modelcontextprotocol/sdk/dist/esm/inMemory.js'
import {Client} from './site/node_modules/@modelcontextprotocol/sdk/dist/esm/client/index.js'
import assert from 'node:assert/strict'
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
try{
 const {tools}=await client.listTools()
 assert.equal(tools.length,6)
 assert.ok(tools.every(t=>t.annotations.readOnlyHint))
 assert.equal((await read('look')).structuredContent.total,4)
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
}finally{await client.close();await srv.close()}
