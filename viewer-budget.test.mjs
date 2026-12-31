import test from 'node:test'
import assert from 'node:assert/strict'
import vm from 'node:vm'
import {readFileSync} from 'node:fs'

const source=readFileSync(new URL('./site/live.poll.js',import.meta.url),'utf8')
function viewer(interval=20000){
 let time=0, timer, events=[{id:1}], calls=0, visible=false
 const handlers={}, bind=(name,fn)=>handlers[name]=fn
 const document={hidden:false,addEventListener:bind},refresh={}
 const ctx=vm.createContext({document,addEventListener:bind,AbortController,Date:class extends Date{static now(){return time}},
  setTimeout(fn,ms){return timer={fn,ms}},clearTimeout(t){if(timer===t)timer=null},
  fetch:async()=>{calls++;return {ok:true,json:async()=>({events,remaining:490,paused:false})}}})
 vm.runInContext(source,ctx)
 ctx.watchWorld({interval,render(){visible=true},unavailable(){visible=false},status:{},refresh})
 return {refresh,handlers,document,get calls(){return calls},get visible(){return visible},
  get delay(){return timer?.ms},change(rows){events=rows},
  async step(){
   // Stay continuously active without generating a wake-up event at 60s.
   const due=time+timer.ms
   time+=timer.ms/2;handlers.wheel()
   time=due;timer.fn();await settle()
  }}
}
const settle=()=>new Promise(resolve=>setImmediate(resolve))
test('stable live viewer reduces requests, new events and removals restore cadence',async()=>{
 const v=viewer();await settle()
 assert.equal(v.delay,20000)
 await v.step()
 assert.equal(v.delay,60000)
 v.change([{id:1},{id:2}]);await v.step()
 assert.equal(v.delay,20000)
 await v.step()
 v.change([{id:2}]);await v.step()
 assert.equal(v.delay,20000)
})
test('manual refresh remains immediate, hidden tabs clear and stop',async()=>{
 const v=viewer(45000);await settle();await v.step()
 assert.equal(v.delay,60000)
 await v.refresh.onclick();assert.equal(v.calls,3)
 v.document.hidden=true;v.handlers.visibilitychange()
 assert.equal(v.visible,false);assert.equal(v.delay,undefined)
 v.document.hidden=false;v.handlers.visibilitychange();await settle()
 assert.equal(v.calls,4);assert.equal(v.visible,true)
})
for(const interval of [20000,30000,45000]){
 for(const busy of [false,true]){
  test('ten minutes of active watching, interval '+interval+' busy '+busy,async()=>{
   const v=viewer(interval);await settle()
   let elapsed=0
   while(elapsed+v.delay<600000){
    assert.ok(v.delay>=interval&&v.delay<=60000)
    if(busy)v.change([{id:v.calls+1}])
    elapsed+=v.delay;await v.step()
   }
   assert.equal(v.calls>=10,true)
   assert.ok(v.calls<=(busy?12:11),String(v.calls)+' reads in ten minutes')
  })
 }
}
test('after a long busy period a quick check becomes available again',async()=>{
 const v=viewer();await settle()
 for(let n=0;n<3;n++){v.change([{id:n+2}]);await v.step()}
 assert.equal(v.delay,60000)
 for(let n=0;n<10;n++){v.change([{id:n+5}]);await v.step()}
 assert.equal(v.delay,20000)
})
