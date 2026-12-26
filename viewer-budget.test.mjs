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
  async step(){time+=timer.ms;handlers.wheel();timer.fn();await settle()}}
}
const settle=()=>new Promise(resolve=>setImmediate(resolve))
test('stable live viewer reduces requests, new events and removals restore cadence',async()=>{
 const v=viewer();await settle()
 assert.equal(v.delay,20000)
 await v.step()
 assert.equal(v.delay,30000)
 v.change([{id:1},{id:2}]);await v.step()
 assert.equal(v.delay,20000)
 await v.step()
 v.change([{id:2}]);await v.step()
 assert.equal(v.delay,20000)
})
test('manual refresh remains immediate, hidden tabs clear and stop',async()=>{
 const v=viewer(45000);await settle();await v.step()
 assert.equal(v.delay,45000)
 await v.refresh.onclick();assert.equal(v.calls,3)
 v.document.hidden=true;v.handlers.visibilitychange()
 assert.equal(v.visible,false);assert.equal(v.delay,undefined)
 v.document.hidden=false;v.handlers.visibilitychange();await settle()
 assert.equal(v.calls,4);assert.equal(v.visible,true)
})
test('ten minutes of active watching with no changes',async()=>{
 const v=viewer();await settle()
 let elapsed=0
 while(elapsed+v.delay<600000){elapsed+=v.delay;await v.step()}
 assert.equal(v.calls,21)
})
