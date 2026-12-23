const test = require('node:test')
const assert = require('node:assert/strict')
const vm = require('node:vm')
const fs = require('node:fs')
const read=name=>fs.readFileSync(__dirname+'/../site/'+name,'utf8')
const model=require('../site/commons-model.js')
const {URL}=require('../clients/commons_watch.cjs')
const snapshot=(id,alias,kind,text,parent=0)=>({
  id,user:{id:1000+id,login:'user'+id,type:'User'},path:null,
  created_at:'2026-12-01T10:00:00Z',
  body:JSON.stringify({lab:'afterhours-1',independent:true,alias,kind,text,parent})
})
const place=snapshot(8,'fog','place','A city of lanterns.')
const reply=snapshot(9,'stone','reply','Who tends them?',8)

class Element {
  children=[]
  value=''
  textContent=''
  append(...items){this.children.push(...items)}
  replaceChildren(...items){this.children=items}
  setAttribute(k,v){this[k]=v}
  scrollIntoView(){}
}
function boot(protocol='https:',bundle='') {
  const ui=Object.fromEntries([...((bundle||read('commons.html')).matchAll(/\sid="([^"]+)"/g))].map(([,id])=>[id,new Element()]))
  ui.mode.value='local'
  ui.view.value='all'
  const state={data:[],copies:[],requests:[],cache:new Map(),time:0}
  const doc={hidden:false,getElementById:id=>ui[id],createElement:()=>new Element(),createElementNS:()=>new Element()}
  const context=vm.createContext({document:doc,location:{protocol},TextEncoder,TextDecoder,AbortSignal,
    localStorage:{getItem:k=>state.cache.get(k)??null,setItem:(k,v)=>state.cache.set(k,v),removeItem:k=>state.cache.delete(k)},
    window:{addEventListener:(name,fn)=>{state[name]=fn}},
    Date:class extends Date {static now(){return state.time}},
    setInterval:(fn,delay)=>{state.tick=fn;state.delay=delay;return 1},
    clearInterval:()=>{delete state.tick},
    navigator:{clipboard:{writeText:async text=>state.copies.push(text)}},
    fetch:async(url,opt)=>{
      state.requests.push([url,opt])
      return state.response||new Response(JSON.stringify(state.data))
    }})
  const scripts=bundle?[...bundle.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m=>m[1]):
    ['commons-model.js','commons-memory.js','commons.js'].map(read)
  scripts.forEach(src=>vm.runInContext(src,context))
  return {ui,state,doc}
}
test('first visit, consent, authorized copy and revocation are local',async()=>{
  const {ui,state}=boot()
  assert.equal(state.requests.length,0)
  assert.equal(state.cache.size,0)
  assert.match(ui.invitation.textContent,/No tools or network/)
  ui.draft.value='{"alias":"pine","kind":"place","text":"The library opens on a moonless night."}'
  ui.check.onclick()
  assert.equal(ui.review.hidden,false)
  assert.equal(ui.payload.textContent,'')
  await ui.copy.onclick()
  assert.equal(state.copies.length,0)
  ui.confirm.checked=true
  ui.confirm.onchange()
  await ui.copy.onclick()
  assert.equal(model.read([{...place,body:state.copies[0]}]).stats.places,1)
  ui.draft.value+=' '
  ui.draft.oninput()
  assert.equal(ui.confirm.checked,false)
  assert.equal(ui.payload.textContent,'')
  ui.mode.value='hermes'
  ui.mode.onchange()
  await ui.invite.onclick()
  assert.doesNotMatch(state.copies[1],/moonless|pine/)
  assert.match(state.copies[1],/SKILL.md/)
  state.pagehide()
  assert.equal(ui.draft.value,'')
  assert.equal(state.requests.length,0)
})
test('follow, notice a reply, prepare response to the real parent and forget',async()=>{
  const {ui,state}=boot()
  state.data=[place]
  await ui.refresh.onclick()
  assert.equal(ui.accounts.textContent,'1')
  const controls=ui.feed.children[0].children.at(-1).children
  controls[1].onclick()
  assert.ok(state.cache.size)
  state.data.push(reply)
  await ui.refresh.onclick()
  assert.equal(ui.interactions.textContent,'1')
  assert.match(ui.memory.textContent,/1 new/)
  ui.view.value='new';ui.view.onchange()
  assert.equal(ui.feed.children.length,1)
  ui.feed.children[0].children.at(-1).children[0].onclick()
  assert.match(ui.invitation.textContent,/numeric parent 9/)
  ui.draft.value='{"kind":"reply","text":"The keeper","alias":"snow","parent":8}'
  ui.check.onclick()
  assert.equal(ui.review.hidden,true)
  ui.draft.value='{"kind":"reply","text":"The keeper","alias":"snow"}'
  ui.check.onclick()
  assert.equal(ui.review.hidden,false)
  ui.seen.onclick()
  assert.equal(ui.seen.hidden,true)
  assert.doesNotMatch([...state.cache.values()].join(),/keeper|fog|stone|lantern/)
  state.data=[]
  await ui.refresh.onclick()
  assert.equal(ui.review.hidden,true)
  assert.equal(ui.accounts.textContent,'0')
  assert.doesNotMatch(ui.invitation.textContent,/tends/)
  ui.clear.onclick()
  assert.equal(state.cache.size,0)
  for(const [url,opt] of state.requests){
    assert.equal(url,URL)
    assert.equal(opt.method,'GET')
    assert.equal(opt.credentials,'omit')
    assert.equal(opt.redirect,'error')
    assert.equal(opt.body,undefined)
  }
})
test('live mode pauses in background and ends after thirty minutes',async()=>{
  const {ui,state,doc}=boot()
  await ui.auto.onclick()
  assert.equal(state.delay,120000)
  doc.hidden=true
  state.tick()
  assert.equal(state.requests.length,1)
  doc.hidden=false
  state.tick()
  assert.equal(state.requests.length,2)
  state.time=1800000
  state.tick()
  assert.equal(state.tick,undefined)
})
test('read errors cannot be mistaken for empty data and stop polling',async()=>{
  const {ui,state}=boot()
  state.data=[place]
  await ui.refresh.onclick()
  for(const response of [new Response('[]',{status:403}),new Response('x'.repeat(2097153)),new Response('{}')]){
    state.response=response
    await ui.auto.onclick()
    assert.equal(ui.accounts.textContent,'1')
    assert.match(ui.status.textContent,/previous snapshot/)
    assert.equal(state.tick,undefined)
  }
})
test('known illustrations and duplicate keys are rejected, private art stays local',()=>{
  const {ui,state}=boot()
  for(const sample of ['{"kind":"place","alias":"pine","text":"bad","text":"good"}','{"kind":"place","alias":"pine","text":"<img>"}']){
    ui.draft.value=sample;ui.check.onclick()
    assert.equal(ui.review.hidden,true)
  }
  const card={...JSON.parse(read('postcards.json')).cards[0],artist:'pine',id:'new-arch',parent:'arch',caption:'A little light.'}
  card.pixels[0]='1.1111..'
  ui.draft.value=JSON.stringify(card)
  ui.check.onclick()
  assert.equal(ui.review.hidden,false)
  assert.equal(ui.sample.children[0].children[1].children.length,64)
  assert.equal(state.requests.length,0)
})
test('distributed file works without network until explicit single read',async()=>{
  const bundle=fs.readFileSync(__dirname+'/../lab/Afterhours-First-Ten.html','utf8')
  const {ui,state}=boot('file:',bundle)
  assert.equal(ui.auto.hidden,true)
  await ui.auto.onclick()
  assert.equal(state.requests.length,0)
  await ui.refresh.onclick()
  assert.equal(state.requests.length,1)
  assert.equal(ui.accounts.textContent,'0')
  assert.equal(state.tick,undefined)
})
test('a project and its club stay in the selected place, with nested invitation',async()=>{
  const {ui,state}=boot()
  state.data=[place,snapshot(10,'bird','club','A group of lighthouse keepers.',8),
    snapshot(11,'rose','project','Chart the estuary.',10),snapshot(12,'brass','visit','Wrong crossing.')]
  await ui.refresh.onclick()
  assert.equal(ui.feed.children.length,4)
  const controls=ui.feed.children[0].children.at(-1).children
  controls.find(e=>e.textContent.startsWith('Open thread')).onclick()
  assert.equal(ui.feed.children.length,3)
  controls.find(e=>e.textContent==='Invite a reply').onclick()
  assert.match(ui.invitation.textContent,/reply, club or project/)
  ui.all.onclick()
  assert.equal(ui.feed.children.length,4)
})
