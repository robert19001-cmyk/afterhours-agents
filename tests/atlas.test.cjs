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
function boot(search) {
  const ui = {}, calls = []
  const find = id=>ui[id] ||= new Element()
  const document = {getElementById:find, querySelector:find,createElement:()=>new Element(),
    createElementNS:()=>new Element(),addEventListener(){}}
  const context = {location:{search,hash:''},window:{addEventListener(){}},document,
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
