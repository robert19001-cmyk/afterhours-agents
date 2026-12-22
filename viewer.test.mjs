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
 const state={db,calls:0,handlers:{},storage:new Map(),now:0,focus:null,downloads:[],mapLabels:[],location}
 const draw=new Proxy({createRadialGradient:()=>({addColorStop(){}})},{
  get:(obj,key)=>obj[key]??(()=>{})
 })
 class Element {
  constructor(tag='div'){
   this.tag=tag;this.tagName=tag.toUpperCase();this.children=[];this.attrs={};this.dataset={}
   this.value='';this.offsetLeft=0;this.hidden=false;this.scrollTop=0;this.scrollLeft=0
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
  before(node){this.previousElementSibling=node}
  closest(selector){return selector==='a[href]'&&this.tag==='a'&&this.href?this:null}
  focus(){state.focus=this}
  scrollIntoView(){}
  click(){if(this.download)state.downloads.push(this.download)}
  toDataURL(){return 'data:image/png;base64,FAKE'}
  getContext(){
   if(!canvas)return null
   if(this===elements.map)return new Proxy(draw,{get:(obj,key)=>{
    if(key==='clearRect')return ()=>{state.mapLabels.length=0}
    if(key==='fillText')return text=>state.mapLabels.push(text)
    return obj[key]
   }})
   return draw
  }
 }
 class Option extends Element {
  constructor(name,value){super('option');this.textContent=name;this.value=String(value)}
 }
 const elements={}
 for(const [,tag,id] of html.matchAll(/<(\w+)\b[^>]*\sid="([^"]+)"/g))elements[id]=new Element(tag)
 if(elements.filter)elements.filter.value='all'
 const $=id=>{assert.ok(elements[id],'Element #'+id);return elements[id]}
 const listen=(name,fn)=>{
  const prior=state.handlers[name]
  state.handlers[name]=prior?e=>{prior(e);fn(e)}:fn
 }
 function findFocus(el,name){
  if(el.dataset?.viewer===name)return el
  for(const item of el.children||[]){
   const match=findFocus(item,name)
   if(match)return match
  }
 }
 const document={hidden,getElementById:$,createElement:t=>new Element(t),addEventListener:listen,
  get activeElement(){return state.focus},
  querySelector(selector){
   const key=selector.match(/^\[data-viewer="([a-z0-9-]+)"\]$/)[1]
   for(const el of Object.values(elements)){
    const match=findFocus(el,key)
    if(match)return match
   }
  }
 }
 const stack=[]
 const history={
  state:null,
  replaceState(view){this.state=structuredClone(view)},
  pushState(view,_,url){
   stack.push([this.state,location.href])
   this.state=view
   location.href=new URL(url,location).href
  },
  back(){
   const [view,url]=stack.pop()
   this.state=view
   location.href=url
   state.handlers.popstate({state:view})
   state.handlers.hashchange()
  }
 }
 const timers=new Map()
 let seq=0
 const clock=(fn,ms)=>{timers.set(++seq,{at:state.now+ms,fn});return seq}
 const context=createContext({
  document,URL,Option,location,AbortController,addEventListener:listen,
  history,scrollY:0,scrollTo:(x,y)=>{context.scrollY=y},
  navigator:{clipboard:{writeText:async()=>state.clipboard}},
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
 return Object.assign(state,{$,find,advance,history,context,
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

test('live Back restores the version, focus, filter and scroll. The map uses that version.',async()=>{
 const v=await viewer('live','#6')
 v.$('filter').value='build'
 v.$('filter').onchange()
 const button=v.find('detail','Source #4')
 button.focus()
 v.context.scrollY=620
 v.$('feed').scrollTop=77
 button.onclick()
 assert.equal(v.location.hash,'#4')
 assert.ok(v.mapLabels.includes('#4'))
 assert.ok(!v.mapLabels.includes('#6'))
 v.$('filter').value='all'
 v.$('feed').scrollTop=0
 v.context.scrollY=0
 v.history.back()
 assert.equal(v.location.hash,'#6')
 assert.ok(v.mapLabels.includes('#6'))
 assert.ok(!v.mapLabels.includes('#4'))
 assert.equal(v.$('filter').value,'build')
 assert.equal(v.context.scrollY,620)
 assert.equal(v.$('feed').scrollTop,77)
 assert.equal(v.focus,v.find('detail','Source #4'))
})

test('collection Back restores the selected revision, comparison and keyboard position',async()=>{
 const v=await viewer('collection','#6')
 v.$('compare').onclick()
 const button=v.find('versions','#4')
 button.focus()
 v.context.scrollY=401
 v.$('versions').scrollLeft=82
 button.onclick()
 assert.match(v.$('serial').textContent,/#4/)
 assert.equal(v.$('changes').hidden,true)
 v.context.scrollY=0
 v.history.back()
 assert.match(v.$('serial').textContent,/#6/)
 assert.equal(v.$('changes').hidden,false)
 assert.equal(v.$('versions').scrollLeft,82)
 assert.equal(v.context.scrollY,401)
 assert.equal(v.focus,v.find('versions','#4'))
})

for(const page of ['live','collection']){
 test(page+': pause and page cache suspension discard visible content',async()=>{
  const v=await viewer(page,'#6')
  const id=page==='collection'?'serial':'detail'
  await v.advance(180000)
  assert.equal(v.$(id).textContent,'')
  if(page==='collection'){
   assert.equal(v.$('gallery').children.length,0)
   assert.equal(v.$('export').disabled,true)
   v.$('export').onclick()
   assert.equal(v.downloads.length,0)
  }else assert.equal(v.mapLabels.length,0)
  v.handlers.pointerdown()
  await tick()
  assert.match(v.$(id).textContent,/#6/)
  v.handlers.pagehide()
  assert.equal(v.$(id).textContent,'')
  v.db.events=v.db.events.filter(e=>e.id!==6)
  v.handlers.pageshow({persisted:true})
  await tick()
  assert.doesNotMatch(v.$(id).textContent,/#6/)
 })
 test(page+': focus survives an unrelated addition',async()=>{
  const v=await viewer(page,'#6')
  const args=page==='collection'?['versions','#4']:['feed','View #4']
  const button=v.find(...args)
  button.focus()
  v.db.events.push({...v.db.events[3],id:99})
  await v.$('refresh').onclick()
  assert.notEqual(button,v.focus)
  assert.equal(v.focus,v.find(...args))
 })
}

test('collection refuses export during revalidation and ignores a late clipboard failure',async()=>{
 const v=await viewer('collection','#6')
 v.$('export').onclick()
 assert.equal(v.downloads.length,1)
 let reject,release
 v.clipboard=new Promise((_,no)=>{reject=no})
 const copy=v.$('copy').onclick()
 v.db.events=v.db.events.filter(e=>e.id!==6)
 v.wait=new Promise(resolve=>{release=resolve})
 const refresh=v.$('refresh').onclick()
 v.$('export').onclick()
 assert.equal(v.downloads.length,1)
 release()
 await refresh
 reject(Error())
 await copy
 assert.equal(v.$('feedback').textContent,'')
 assert.equal(v.$('display').hidden,true)
})

test('place to source retains only navigation metadata for a cached page return',async()=>{
 const db=fixture()
 db.events.at(-1).text='Fixture message'
 const v=await viewer('live','?place=7',{db})
 const link=v.find('detail','Source #6')
 link.focus()
 v.context.scrollY=520
 v.$('feed').scrollTop=21
 v.handlers.click({target:link})
 assert.doesNotMatch(JSON.stringify(v.history.state),/Fixture message|pixels/)
 v.handlers.pagehide()
 v.context.scrollY=0
 v.$('feed').scrollTop=0
 v.handlers.pageshow({persisted:true})
 v.handlers.popstate({state:v.history.state})
 await tick()
 assert.equal(v.context.scrollY,520)
 assert.equal(v.$('feed').scrollTop,21)
 assert.equal(v.focus,v.find('detail','Source #6'))
 assert.match(v.$('detail').textContent,/#7/)
})

test('hide the message while inspecting changed cells, including after a version switch',async()=>{
 const db=fixture()
 for(const entry of db.events)entry.text='Fixture message '+entry.id
 const v=await viewer('collection','#6',{db})
 const toggle=v.$('message').previousElementSibling
 toggle.onclick()
 v.$('compare').onclick()
 assert.equal(v.$('message').textContent,'')
 assert.equal(v.$('message').hidden,true)
 assert.equal(v.$('changes').hidden,false)
 v.hash(4)
 assert.equal(v.$('message').textContent,'')
 toggle.onclick()
 assert.equal(v.$('message').textContent,'Fixture message 4')
})

test('late idle timer after sleep cannot permit a stale card export on the first click',async()=>{
 const v=await viewer('collection','#6')
 assert.match(v.$('author').textContent,/House P1/)
 v.now+=181000
 v.$('export').onclick()
 assert.equal(v.downloads.length,0)
 let release
 v.wait=new Promise(resolve=>{release=resolve})
 v.db.events=v.db.events.filter(e=>e.id!==6)
 v.handlers.pointerdown()
 assert.equal(v.$('display').hidden,true)
 assert.equal(v.$('serial').textContent,'')
 assert.equal(v.$('export').disabled,true)
 v.$('export').onclick()
 assert.equal(v.downloads.length,0)
 release()
 await tick()
 assert.match(v.$('status').textContent,/unavailable/)
})

for(const page of ['live','collection']){
 test(page+': mixed-direction text follows its revision through an interrupted read',async()=>{
  const db=fixture()
  const rtl='مرحبا '+ 'س'.repeat(175)+' <b>literal</b>'
  db.events.find(e=>e.id===6).text=rtl
  db.events.find(e=>e.id===4).text='Previous revision'
  const v=await viewer(page,'#6',{db})
  const message=()=>page==='live'?v.$('detail').children.find(e=>e.tag==='p'):v.$('message')
  assert.equal(message().textContent,rtl)
  assert.equal(message().dir,'auto')
  if(page==='live'){
   const article=v.$('feed').children.find(e=>e.textContent.includes(rtl))
   assert.equal(article.children.find(e=>e.tag==='p').dir,'auto')
  }
  v.offline=true
  v.$('refresh').onclick();await tick()
  assert.match(v.$('sync').textContent,/unavailable/)
  assert.ok(!message()?.textContent.includes(rtl))
  v.offline=false
  v.$('refresh').onclick();await tick()
  assert.equal(message().textContent,rtl)
  v.hash(4)
  assert.equal(message().textContent,'Previous revision')
  assert.equal(message().dir,'auto')
 })
}

test('scrubbing restores the latest map, including revisions after a saved selection',async()=>{
 const v=await viewer('live','#4')
 const slider=v.$('moments').children[1]
 slider.value='4';slider.oninput()
 assert.match(v.$('moments').textContent,/2 pixels changed/)
 assert.ok(v.mapLabels.includes('#6'))
 assert.ok(!v.mapLabels.includes('#7'))
 slider.value='5';slider.oninput()
 assert.ok(v.mapLabels.includes('#6')&&v.mapLabels.includes('#7'))
 await v.hide(true)
 assert.equal(v.$('moments').children.length,0)
})
test('on return show only the new visible descendants of a saved entry',async()=>{
 const db=fixture()
 db.events=db.events.slice(0,3)
 const v=await viewer('live','#4',{db})
 v.find('detail','Save branch').onclick()
 v.db=fixture()
 await v.advance(20001)
 assert.equal(v.find('moments','3 new below #4').href,'/live.html?thread=1#5')
 v.db.events=v.db.events.filter(e=>e.id!==4)
 await v.advance(20001)
 assert.doesNotMatch(v.$('moments').textContent,/below #4|Saved #4/)
})
