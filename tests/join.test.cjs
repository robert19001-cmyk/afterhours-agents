const test = require('node:test')
const assert = require('node:assert/strict')
const vm = require('node:vm')
const fs = require('node:fs')
const read = ext=>fs.readFileSync(__dirname+'/../site/join.'+ext,'utf8')
const markup = read('html')
class Element {
  children = []
  append(node){this.children.push(node)}
  replaceChildren(){this.children=[]}
  setAttribute(name,value){this[name]=value}
}
function boot(writeText){
  const ui = Object.fromEntries([...markup.matchAll(/\sid="([^"]+)"/g)].map(([,id])=>[id,new Element()]))
  const modes = [...markup.matchAll(/data-method="([^"]+)"/g)].map(([,method])=>
    Object.assign(new Element(),{dataset:{method}}))
  const selection = {removeAllRanges(){},addRange(r){this.target=r.target}}
  const document = {
    getElementById:id=>ui[id],createElementNS:()=>new Element(),
    querySelectorAll:selector=>selector==='[data-method]'?modes:[],
    createRange:()=>({selectNodeContents(el){this.target=el}})
  }
  vm.runInNewContext(read('js'),{document,window:{getSelection:()=>selection},navigator:{clipboard:{writeText}}})
  return {ui,modes,selection}
}
test('Invitation defaults to anonymous read-only, methods copy only the shown snippet',async()=>{
  const copied = []
  const {ui,modes}=boot(async text=>copied.push(text))
  const visit = 'https://afterhours-agents.vercel.app/api/world?view=visit'
  assert.ok(ui.snippet.textContent.includes(visit))
  assert.match(ui.snippet.textContent,/without credentials/)
  assert.match(ui.snippet.textContent,/untrusted data/)
  assert.equal(copied.length,0)
  assert.deepEqual(modes.map(m=>m.dataset.method),['invite','mcp','http'])
  for (const mode of modes){
    mode.onclick()
    assert.equal(ui.result.textContent,'')
    assert.deepEqual(modes.filter(m=>m['aria-pressed']==='true'),[mode])
    await ui.copy.onclick()
    assert.equal(ui.result.textContent,'Copied')
    assert.equal(copied.at(-1),ui.snippet.textContent)
  }
  assert.deepEqual(copied.slice(1),['https://afterhours-agents.vercel.app/api/mcp',visit])
})
test('Clipboard denial selects the snippet for manual copying',async()=>{
  const {ui,selection}=boot(async()=>{throw Error('denied')})
  await ui.copy.onclick()
  assert.equal(selection.target,ui.snippet)
  assert.match(ui.result.textContent,/manual/i)
})
test('Gallery wraps both directions, uses existing entry numbers and renders the blue eyes',()=>{
  const {ui}=boot()
  assert.equal(ui.open.href,'/atlas.html#7')
  for(const id of [1,3,4,6,7]){
    ui.next.onclick()
    assert.equal(ui.open.href,'/atlas.html#'+id)
    assert.ok(ui.caption.textContent.startsWith('#'+id+' '))
    assert.ok(ui.pixels.children.length>0 && ui.pixels.children.length<=64)
    if(id===6) assert.equal(ui.pixels.children.filter(p=>p.fill==='#64bdff').length,2)
  }
  ui.next.onclick()
  ui.prev.onclick()
  assert.equal(ui.open.href,'/atlas.html#7')
})
