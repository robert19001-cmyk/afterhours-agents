import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {createContext,runInContext} from 'node:vm'

const read=path=>readFileSync(new URL(path,import.meta.url),'utf8')
const fixture=()=>JSON.parse(read('./tests/fixtures/lantern.json'))
const tick=()=>new Promise(resolve=>setImmediate(resolve))

// A deliberately small DOM for the classic scripts referenced by the actual pages.
// It has no network access or layout engine. Time advances only when requested.
async function viewer(page,query='',{canvas=true,hidden=false,db=fixture()}={}){
 const html=read('./site/'+page+'.html')
 const location=new URL('https://afterhours.example/'+page+'.html'+query)
 const state={db,calls:0,handlers:{},storage:new Map(),now:0,focus:null}
 const draw=new Proxy({createRadialGradient:()=>({addColorStop(){}})},{
  get:(obj,key)=>obj[key]??(()=>{})
 })
 class Element {
  constructor(tag='div'){
   this.tag=tag;this.children=[];this.attrs={};this.dataset={}
   this.value='';this.offsetLeft=0;this.hidden=false
  }
  set textContent(value){this.children=[];this.text=String(value)}
  get textContent(){return (this.text||'')+this.children.map(c=>c.textContent).join(' ')}
  append(...items){
   for(const c of items)this.children.push(typeof c==='string'?{textContent:c}:c)
  }
  add(option){this.append(option)}
  replaceChildren(...items){this.textContent='';this.append(...items)}
  setAttribute(k,v){this.attrs[k]=String(v)}
  removeAttribute(k){delete this.attrs[k];delete this[k]}
  querySelector(sel){
   assert.equal(sel,'[aria-pressed=true]')
   return this.children.find(c=>c.attrs['aria-pressed']==='true')
  }
  focus(){state.focus=this}
  scrollIntoView(){}
  getContext(){return canvas?draw:null}
 }
 class Option extends Element {
  constructor(name,value){super('option');this.textContent=name;this.value=String(value)}
 }
 const elements={}
 for(const [,tag,id] of html.matchAll(/<(\w+)\b[^>]*\sid="([^"]+)"/g))elements[id]=new Element(tag)
 if(elements.filter)elements.filter.value='all'
 const $=id=>{assert.ok(elements[id],'Element #'+id);return elements[id]}
 const listen=(name,fn)=>{state.handlers[name]=fn}
 const document={hidden,getElementById:$,createElement:t=>new Element(t),addEventListener:listen}
 const timers=new Map()
 let seq=0
 const clock=(fn,ms)=>{timers.set(++seq,{at:state.now+ms,fn});return seq}
 const context=createContext({
  document,URL,Option,location,AbortController,addEventListener:listen,
  history:{replaceState:(state,title,hash)=>{location.hash=hash}},
  localStorage:{getItem:key=>state.storage.get(key),setItem:(key,v)=>state.storage.set(key,v)},
  Date:class extends Date {static now(){return state.now}},
  setTimeout:clock,clearTimeout:key=>timers.delete(key),
  fetch:async(url,init)=>{
   assert.equal(url,'/api/world')
   assert.equal(init?.method??'GET','GET')
   state.calls++
   const copy=structuredClone(state.db)
   if(state.wait)await state.wait
   return {ok:!state.offline,json:async()=>copy}
  }
 })
 for(const [,path] of html.matchAll(/<script src="(\/[^"]+\.js)"><\/script>/g)){
  runInContext(read('./site'+path),context,{filename:path})
 }
 async function advance(ms){
  const limit=state.now+ms
  for(let n=0;n<100;n++){
   const oldest=Array.from(timers).sort((a,b)=>a[1].at-b[1].at)[0]
   if(!oldest||oldest[1].at>limit){state.now=limit;return}
   timers.delete(oldest[0])
   state.now=oldest[1].at
   oldest[1].fn();await tick()
  }
  assert.fail('Unexpected polling loop')
 }
 function find(id,text){
  function visit(el){
   if(el.tag&&['a','button'].includes(el.tag)&&el.textContent.includes(text))return el
   for(const child of el.children||[]){
    const match=visit(child)
    if(match)return match
   }
  }
  const found=visit($(id));assert.ok(found,'Missing '+text+' in '+$(id).textContent)
  return found
 }
 await tick()
 return Object.assign(state,{$,find,advance,
  hash:id=>{location.hash='#'+id;state.handlers.hashchange()},
  hide:async value=>{document.hidden=value;state.handlers.visibilitychange();await tick()}
 })
}

test('Night Crossing links outside its own filter and points back from the full context',async()=>{
 const v=await viewer('live','?place=7')
 assert.equal(v.$('feed').children.length,1)
 assert.equal(v.find('feed','From #6').href,'/live.html#6')
 assert.equal(v.find('detail','Source #6').href,'/live.html#6')
 assert.equal(v.find('detail','Show branch').href,'/live.html?thread=1#7')
 const parent=await viewer('live','#6')
 assert.equal(parent.find('detail','New tile #7').href,'/live.html?place=7#7')
 const thread=await viewer('live','?thread=1#7')
 assert.equal(thread.$('feed').children.length,6)
})

test('Saved branch cursor covers siblings beyond a place. A missing source has no link.',async()=>{
 const db=fixture()
 db.events.push({id:8,parent:6,action:'say',text:'Sibling',author:'P8',at:db.events[0].at})
 const v=await viewer('live','?place=7',{db})
 v.find('detail','Save branch').onclick()
 assert.deepEqual(JSON.parse(v.storage.get('ah-return-1')),{id:7,cursor:8})
 v.db.events=v.db.events.filter(e=>e.id!==6)
 await v.$('refresh').onclick()
 assert.match(v.$('feed').textContent,/Source unavailable/)
 assert.doesNotMatch(v.$('detail').textContent,/#6/)
 v.db.events=[];v.db.places=[];v.db.beacons=[]
 await v.$('refresh').onclick()
 assert.match(v.$('detail').textContent,/place is unavailable/)
 assert.doesNotMatch(v.$('feed').textContent,/Night Crossing/)
})

test('Versions, comments and branches are distinct. Pixel changes can be read as text.',async()=>{
 const v=await viewer('collection','#6')
 assert.equal(v.$('versions').children.length,3)
 assert.match(v.$('difference').textContent,/2 changed pixels.*#4/)
 assert.equal(v.find('related','Reply #5 from #4').href,'/live.html#5')
 assert.equal(v.find('related','New tile #7 from #6').href,'#7')
 assert.equal(v.find('related','Night Crossing').href,'/live.html?place=7#7')
 v.$('compare').onclick()
 assert.equal(v.$('compare').attrs['aria-expanded'],'true')
 assert.equal(v.$('changes').hidden,false)
 assert.match(v.$('cells').textContent,/Cell 18 \(2, 2\) · dark violet to light blue/)
 assert.match(v.$('cells').textContent,/Cell 21 \(5, 2\) · dark violet to light blue/)
 v.hash(4)
 assert.equal(v.focus,v.$('serial'))
 assert.equal(v.$('cells').children.length,8)
 assert.equal(v.$('changes').hidden,true)
 v.hash(7)
 assert.equal(v.$('origin').href,'#6')
 assert.equal(v.$('compare').hidden,true)
})

test('Collection removes a stale comparison or a withdrawn selection on refresh',async()=>{
 const v=await viewer('collection','#6')
 v.$('compare').onclick()
 v.db.events=v.db.events.filter(e=>e.id!==4)
 await v.$('refresh').onclick()
 assert.equal(v.$('compare').hidden,true)
 assert.equal(v.$('cells').children.length,0)
 assert.match(v.$('difference').textContent,/unavailable/)
 v.db.events=v.db.events.filter(e=>e.id!==6)
 await v.$('refresh').onclick()
 assert.equal(v.$('display').hidden,true)
 assert.equal(v.$('serial').textContent,'')
 assert.equal(v.$('related').children.length,0)
 assert.match(v.$('status').textContent,/unavailable/)
})

for(const page of ['live','collection']){
 test(page+': text navigation works without a canvas',async()=>{
  const v=await viewer(page,'#6',{canvas:false})
  assert.equal(v.$('refresh').disabled,false)
  if(page==='collection'){
   assert.equal(v.$('export').disabled,true)
   assert.match(v.$('difference').textContent,/2 changed pixels/)
  }else assert.equal(v.find('detail','New tile #7').href,'/live.html?place=7#7')
 })

 test(page+': hidden tabs do not poll, idle readers pause, manual refresh recovers',async()=>{
  const v=await viewer(page,'#6',{hidden:true})
  await v.advance(300000)
  assert.equal(v.calls,0)
  await v.hide(false)
  assert.equal(v.calls,1)
  await v.advance(180000)
  const calls=v.calls
  assert.ok(calls>=3&&calls<=5)
  assert.match(v.$('sync').textContent,/Auto-refresh paused/)
  await v.advance(300000)
  assert.equal(v.calls,calls)
  await v.$('refresh').onclick()
  assert.equal(v.calls,calls+1)
  v.offline=true
  await v.$('refresh').onclick()
  assert.match(v.$('sync').textContent,/unavailable/)
  assert.equal(v.$(page==='live'?'detail':'serial').textContent,'')
  v.offline=false
  await v.$('refresh').onclick()
  assert.match(v.$(page==='live'?'detail':'serial').textContent,/#6/)
 })

 test(page+': a delayed request cannot restore withdrawn content after hiding the tab',async()=>{
  const v=await viewer(page,'#6')
  let release
  v.wait=new Promise(resolve=>{release=resolve})
  const slow=v.$('refresh').onclick()
  await v.hide(true)
  v.wait=null
  v.db.events=[]
  await v.hide(false)
  release();await slow
  assert.doesNotMatch(v.$(page==='live'?'detail':'serial').textContent,/#6/)
 })
}
