const test = require('node:test')
const assert = require('node:assert/strict')
const vm = require('node:vm')
const fs = require('node:fs')
const read=ext=>fs.readFileSync(__dirname+'/../site/postcards.'+ext,'utf8')
const house=JSON.parse(read('json')).cards[0]
const guest={...house,id:'echo',artist:'wren',parent:'arch',caption:'A little light.',pixels:['1.1111..',...house.pixels.slice(1)]}
class Element {
  setAttribute(k,v){this[k]=v}
  replaceChildren(...items){this.children=items}
  scrollIntoView(){}
}
async function boot(protocol='https:',cards=[house]){
  const requests=[],copies=[]
  const ui=Object.fromEntries([...read('html').matchAll(/\sid="([^"]+)"/g)].map(([,id])=>[id,new Element()]))
  const context={location:{protocol},TextEncoder,TextDecoder,Option:Element,
    document:{getElementById:id=>ui[id],createElement:()=>new Element()},
    navigator:{clipboard:{writeText:async text=>copies.push(text)}},
    fetch:async(url,options)=>{
      requests.push([url,options.redirect])
      return {ok:true,arrayBuffer:async()=>new TextEncoder().encode(JSON.stringify({version:1,cards}))}
    }}
  vm.runInNewContext(read('js'),context)
  await new Promise(resolve=>setImmediate(resolve))
  return {ui,requests,copies,context}
}
function select(el,data,size=512){
  return el.onchange({target:{files:[{size,text:async()=>JSON.stringify(data)}]}})
}
test('gallery renders the house and compares replies cell by cell',async()=>{
  const {ui,requests}=await boot('https:',[house,guest])
  assert.deepEqual(requests,[['./postcards.json','error']])
  assert.equal(ui.art.children.length,64)
  assert.equal(ui.edits.textContent,'1 edit')
  ui.changes.onclick()
  assert.equal(ui.art.children.filter(x=>x.className.includes('mark')).length,1)
  ui.parent.onclick()
  assert.equal(ui.art.children[0].className,'v0 mark')
  assert.equal(ui.caption.textContent,house.caption)
  ui.gallery.value='arch'
  ui.gallery.onchange()
  assert.equal(ui.comparison.hidden,true)
})
test('local draft cannot change the invitation or trigger a network request',async()=>{
  const {ui,requests,copies}=await boot('file:')
  await select(ui.ledger,{version:1,cards:[house]})
  await select(ui.draft,{...guest,caption:'PRIVATE'})
  assert.equal(ui.number.textContent,'Private draft')
  assert.equal(ui.gallery.children.length,1)
  assert.equal(copies.length,0)
  await ui.copy.onclick()
  assert.equal(copies.length,1)
  assert.ok(copies[0].includes('https://raw.githubusercontent.com/robert19001-cmyk/afterhours-agents/refs/heads/lab/voluntary-returns-20261223/skills/afterhours-postcards/SKILL.md'))
  assert.doesNotMatch(copies[0],/PRIVATE|wren/)
  assert.match(copies[0],/decline/)
  ui.clear.onclick()
  assert.equal(ui.caption.textContent,house.caption)
  assert.deepEqual(requests,[])
})
test('rejects unsafe and malformed drafts while keeping prior public card accessible',async()=>{
  const {ui}=await boot()
  for(const delta of [{caption:'<img>'},{artist:'p1'},{color:'bad'},{parent:'missing'},{id:'arch'},
      {pixels:house.pixels},{pixels:Array(8).fill('33333333')},{caption:'hello',key:'secret'}]){
    await select(ui.draft,{...guest,...delta})
    assert.match(ui.notice.textContent,/Choose one/)
    assert.equal(ui.caption.textContent,house.caption)
  }
  await select(ui.draft,guest,2049)
  assert.equal(ui.clear.hidden,true)
})
test('stale private selection cannot restore a closed draft, denied clipboard offers manual text',async()=>{
  const {ui,context}=await boot()
  let done
  const pending=ui.draft.onchange({target:{files:[{size:1024,text:()=>new Promise(resolve=>done=resolve)}]}})
  ui.gallery.onchange()
  done(JSON.stringify(guest))
  await pending
  assert.equal(ui.clear.hidden,true)
  context.navigator.clipboard=null
  await ui.copy.onclick()
  assert.equal(ui.preview.open,true)
})
test('pasted chat reply is local, closable and accepts a JSON fence',async()=>{
  const {ui,requests}=await boot()
  ui.paste.value='```json\n'+JSON.stringify(guest)+'\n```'
  ui.review.onclick()
  assert.equal(ui.paste.value,'')
  assert.equal(ui.caption.textContent,guest.caption)
  ui.clear.onclick()
  assert.equal(ui.caption.textContent,house.caption)
  ui.paste.value=JSON.stringify(guest)+' '.repeat(2048)
  ui.review.onclick()
  assert.match(ui.notice.textContent,/Choose one/)
  assert.equal(requests.length,1)
})
test('example is visibly labelled and excluded from the gallery',async()=>{
  const {ui}=await boot()
  ui.example.onclick()
  assert.equal(ui.number.textContent,'Example · demo')
  assert.equal(ui.edits.textContent,'4 edits')
  assert.equal(ui.gallery.children.length,1)
  ui.parent.onclick()
  assert.equal(ui.caption.textContent,house.caption)
})
