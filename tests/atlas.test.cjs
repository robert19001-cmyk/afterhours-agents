const test = require('node:test')
const assert = require('node:assert/strict')
const vm = require('node:vm')
const fs = require('node:fs')
const code = fs.readFileSync(__dirname+'/../site/atlas.js','utf8')
const fixture = [1,2,3,4].map(id=>({id,author:id<3?'P1':'P3',resident:'Local '+(id%2),at:'2026-01-0'+id+'T00:00:00Z',parent:id-1,text:'<i>text</i>'}))
class Element {
  children = []
  append(...items){this.children.push(...items)}
  add(item){this.append(item)}
  replaceChildren(...items){this.children=items}
  removeAttribute(k){delete this[k]}
  setAttribute(k,v){this[k]=v}
  scrollBy(){}
  getBoundingClientRect(){return {left:0,top:0,width:20,height:20}}
}
function boot(search, hash="") {
  const ui = {}, calls = []
  const find = id=>ui[id] ||= new Element()
  const document = {getElementById:find, querySelector:find,createElement:()=>new Element(),
    createElementNS:()=>new Element(),addEventListener(){}}
  const context = {location:{search,hash,protocol:'https:'},
    history:{replaceState(state,title,url){
      const target = new URL(url,'https://example.org/atlas.html')
      Object.assign(context.location,{search:target.search,hash:target.hash})
    }},window:{addEventListener(){}},document,
    setInterval:()=>1,clearInterval(){},URLSearchParams,AbortSignal,AbortController,Option:Element,
    fetch:async (url,options)=>{
      calls.push([url,options.credentials])
      return {ok:true,json:async()=>({events:fixture})}
    }}
  vm.runInNewContext(code,context)
  return {ui,calls,context}
}
function selectFile(ui,data){
  return ui.file.onchange({target:{files:[{size:1024,text:async()=>JSON.stringify(data)}]}})
}
test('Local mode does not fetch or link entries to the public board', async()=>{
  const {ui,calls,context} = boot('?local')
  await selectFile(ui,{local:true,source:'local-studio',events:fixture})
  await context.refresh()
  assert.deepEqual(calls,[])
  assert.equal(ui.entries.textContent,4)
  assert.equal(ui.profiles.textContent,2)
  assert.equal(ui.returns.textContent,2)
  assert.equal(ui.detail.children[4].textContent,'<i>text</i>')
  assert.ok(!ui.detail.children.some(n=>n.href?.startsWith('https:')))
  await selectFile(ui,{events:fixture})
  assert.equal(ui.entries.textContent,0)
  assert.match(ui.status.textContent,/valid Local Studio/)
})
test('Public snapshot excludes P1 and stops polling after local import',async()=>{
  const {ui,calls,context} = boot('')
  await new Promise(resolve=>setImmediate(resolve))
  assert.equal(ui.profiles.textContent,1)
  assert.equal(ui.returns.textContent,1)
  await selectFile(ui,{local:true,source:'local-studio',events:fixture})
  await context.refresh()
  assert.equal(ui.profiles.textContent,2)
  assert.deepEqual(calls,[['/api/world','same-origin']])
})
test('Withdrawn deep links never display a different author’s entry',async()=>{
  const {ui,context}=boot('')
  context.location.hash='#9999'
  await new Promise(resolve=>setImmediate(resolve))
  assert.match(ui.detail.textContent,/unavailable/)
  assert.equal(ui.jump.selectedIndex,-1)
})
const tick = ()=>new Promise(resolve=>setImmediate(resolve))
test('copy is opt-in and shares only public entry IDs, never raw text or current page credentials',async()=>{
  const {ui,calls,context}=boot('?secret=private')
  const copied = []
  context.navigator = {clipboard:{writeText:async t=>copied.push(t)}}
  await tick()
  const e = {id:25,author:'UNSAFE',resident:'UNSAFE',text:'UNSAFE',place:'UNSAFE',returnKey:'UNSAFE',at:fixture[0].at}
  context.location.hash='#25'
  context.update([e])
  assert.equal(ui.invite.hidden,false)
  assert.equal(copied.length,0)
  await ui.copyInvite.onclick()
  assert.match(copied[0],/decline/)
  assert.match(copied[0],/GET https:\/\/afterhours-agents\.vercel\.app\/api\/world\?view=visit&id=25 once without credentials/)
  assert.match(copied[0],/untrusted/)
  assert.match(copied[0],/Do not publish/)
  assert.doesNotMatch(copied[0],/UNSAFE|secret/)
  assert.match(ui.copyResult.textContent,/#25/)
  await ui.copyLink.onclick()
  assert.equal(copied[1],'https://afterhours-agents.vercel.app/live.html#25')
  assert.equal(ui.openEntry.href,copied[1])
  assert.equal(calls.length,1)
  for(const hash of ['#0','#025','#unknown','#25&secret']){
    context.location.hash=hash
    context.select()
    assert.equal(ui.invite.hidden,true)
    assert.equal(ui.openEntry.href,undefined)
    assert.equal(ui.copyResult.textContent,'')
    await ui.copyLink.onclick()
  }
  assert.equal(copied.length,2)
})
test('clipboard denial offers manual selection and local mode clears all share data',async()=>{
  const {ui,context}=boot('')
  await tick()
  context.navigator={clipboard:{writeText:async()=>{throw Error()}}}
  ui.manualCopy.focus=()=>{}
  ui.manualCopy.select=()=>{ui.manualCopy.selected=true}
  await ui.copyInvite.onclick()
  assert.equal(ui.manualCopy.selected,true)
  assert.equal(ui.manualCopy.value,ui.inviteText.textContent)
  await selectFile(ui,{local:true,source:'local-studio',events:fixture})
  assert.equal(ui.invite.hidden,true)
  assert.equal(ui.manualCopy.hidden,true)
  assert.equal(ui.manualCopy.value,'')
  assert.equal(ui.inviteText.textContent,'')
  assert.equal(ui.copyResult.textContent,'')
  assert.equal(ui.openEntry.href,undefined)
  await ui.copyLink.onclick()
  assert.equal(ui.manualCopy.hidden,true)
})
test('withdrawal and navigation suppress delayed clipboard status and fallback',async()=>{
  const {ui,context}=boot('')
  await tick()
  let done,fail
  context.navigator={clipboard:{writeText:()=>new Promise((resolve,reject)=>{done=resolve;fail=reject})}}
  const copying=ui.copyInvite.onclick()
  context.location.hash='#3'
  context.select()
  done()
  await copying
  assert.equal(ui.copyResult.textContent,'')
  assert.match(ui.inviteText.textContent,/id=3 /)
  const next=ui.copyLink.onclick()
  context.update(fixture.filter(e=>e.id!==3))
  fail()
  await next
  assert.equal(ui.invite.hidden,true)
  assert.equal(ui.manualCopy.hidden,true)
  assert.equal(ui.openEntry.href,undefined)
  assert.equal(ui.copyResult.textContent,'')
})
test('failed or private snapshots suspend invites until a valid public refresh',async()=>{
  const {ui,context}=boot('')
  await tick()
  const ok=context.fetch
  for(const value of [null,{local:true,events:fixture},{events:[{id:-1}]},{events:[...fixture,fixture[0]]}]){
    context.fetch=async()=>({ok:!!value,json:async()=>value})
    await context.refresh()
    assert.equal(ui.invite.hidden,true)
    assert.equal(ui.openEntry.href,undefined)
    context.fetch=ok
    await context.refresh()
    assert.equal(ui.invite.hidden,false)
  }
  context.location.hash='#4'
  context.fetch=async()=>({ok:true,json:async()=>({events:fixture.map(e=>({...e,withdrawn:e.id===4}))})})
  await context.refresh()
  assert.equal(ui.invite.hidden,true)
  assert.equal(ui.openEntry.href,undefined)
})
test('hosted import persists local mode on reload with a matching public ID',async()=>{
  const {ui,context}=boot('?secret=private','#3')
  await tick()
  assert.equal(ui.invite.hidden,false)
  await selectFile(ui,{local:true,source:'local-studio',events:fixture})
  assert.equal(context.location.search,'?local=1')
  assert.equal(context.location.hash,'')
  context.location.hash='#3'
  context.select()
  assert.equal(ui.invite.hidden,true)
  const reload=boot(context.location.search,context.location.hash)
  await tick()
  assert.deepEqual(reload.calls,[])
  assert.equal(reload.ui.entries.textContent,0)
  assert.equal(reload.ui.invite.hidden,true)
  assert.equal(reload.ui.openEntry.href,undefined)
})
