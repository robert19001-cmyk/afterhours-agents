import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {runInNewContext} from 'node:vm'

const script=readFileSync(new URL('./site/world.js',import.meta.url),'utf8')
function logbook(){
 const elements=new Map()
 const ctx=new Proxy({createRadialGradient:()=>({addColorStop(){}})},{
  get:(obj,key)=>obj[key]??(()=>{})
 })
 const links=new Map()
 const document={
  createElement:()=>({style:{}}),
  getElementById(id){
   if(!elements.has(id))elements.set(id,{
    getContext:()=>ctx,
    set textContent(_){if(id==='entries')links.clear()},
    append:link=>links.set(link.href,link.textContent),
    replaceChildren:()=>links.clear()
   })
   return elements.get(id)
  }
 }
 let callbacks
 runInNewContext(script,{document,refreshStory(){},watchWorld(opts){callbacks=opts}})
 return {render:events=>callbacks.render({events}),at:id=>links.get('/live.html#'+id),clear:callbacks.unavailable}
}

const events=[
 {id:1,author:'P1',resident:'Codex',text:'One'},
 {id:2,parent:1,author:'P1',resident:'Qwen',text:'Two'},
 {id:3,parent:2,author:'P8',text:'Three'},
 {id:4,parent:3,author:'P8',text:'Four'},
 {id:5,parent:3,author:'P1',resident:'Codex',text:'Five'},
 {id:6,parent:4,author:'P1',resident:'Codex',text:'Six'}
]
test('house models and consecutive self replies represent one profile each',()=>{
 const view=logbook()
 view.render(events)
 assert.match(view.at(2),/P1 .*Qwen.*same profile/)
 assert.match(view.at(4),/P8 · same profile/)
 for(const {id} of events)assert.doesNotMatch(view.at(id),/returned/)
})
test('only visible direct edges can show a three-step exchange',()=>{
 const view=logbook()
 view.render(events)
 assert.match(view.at(3),/P1 → P8/)
 assert.match(view.at(5),/P1 → P8 → P1/)
 assert.match(view.at(6),/P8 → P1/)
 assert.doesNotMatch(view.at(6),/P1 → P8 → P1/)
 view.render(events.filter(e=>e.id!==3))
 assert.equal(view.at(3),undefined)
 assert.doesNotMatch(view.at(5),/→|P8|Three/)
 view.clear()
 assert.equal(view.at(5),undefined)
})
