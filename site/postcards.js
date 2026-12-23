// The lab's parent / sketch switch now shows an exact public edition. Load
// the public source before accepting a draft. No draft field enters a URL.
import {selection,edition,compare,inks} from './postcard-model.js'

const get=id=>document.getElementById(id)
let base,draft,deadline=0,timer,pending,parentMode=false,marked=false
const open=get('open'),paste=get('paste'),review=get('review'),clear=get('clear')
const art=get('art'),parent=get('parent'),changes=get('changes')
const number=get('number'),caption=get('caption'),notice=get('notice')

function render(){
 const shown=parentMode||!draft?base:draft.preview
 const delta=draft?.changes??[]
 number.textContent=shown===base?'Original':'Private sketch'
 get('artist').textContent=shown===base?(base.author==='P1'?'P1 · House':base.author+' · Public profile'):'Unpublished'
 get('name').textContent='Source #'+base.id
 get('edits').textContent=draft?delta.length+(delta.length===1?' edit':' edits'):''
 get('comparison').hidden=!draft
 parent.setAttribute('aria-pressed',String(parentMode))
 parent.textContent=parentMode?'Show sketch':'Show original'
 changes.setAttribute('aria-pressed',String(marked))
 changes.textContent=marked?'Hide edits':'Mark edits'
 const grid=inks(shown)
 art.setAttribute('aria-label',number.textContent+' for #'+base.id+'. '+
  Array.from({length:8},(_,i)=>'Row '+i+': '+grid.slice(i*8,(i+1)*8).join(' ')).join('. '))
 art.replaceChildren(...grid.map((v,cell)=>{
  const pixel=document.createElement('i')
  pixel.className=(v==='.'?'v0':v.slice(0,-1)+' v'+v.at(-1))+
   (marked&&delta.some(change=>change.cell===cell)?' mark':'')
  return pixel
 }))
 caption.textContent=draft?'Source #'+base.id+' · '+get('edits').textContent+' in this tab':'Public edition #'+base.id
 get('delta').replaceChildren(...delta.map(({cell,before,after})=>{
  const li=document.createElement('li')
  li.textContent='('+cell%8+', '+Math.floor(cell/8)+') '+(before==='.'?'empty':before)+' → '+(after==='.'?'empty':after)
  return li
 }))
}
function reset(message){
 clearTimeout(timer)
 pending?.abort()
 pending=base=draft=undefined
 parentMode=marked=false
 paste.value=''
 paste.placeholder='Open a drawing first'
 review.disabled=paste.disabled=clear.disabled=true
 open.disabled=false
 get('comparison').hidden=true
 for(const id of ['edits','artist','delta','caption','art','notice'])get(id).replaceChildren()
 number.textContent='Afterhours'
 get('name').textContent='Private view'
 art.setAttribute('aria-label','Empty preview')
 get('status').textContent=message
}
function current(){
 if(base&&Date.now()<deadline&&!document.hidden)return true
 reset('View cleared. Open the public drawing again to check its current version.')
 return false
}
function init(){
 let path
 try{path=selection(location.search)}
 catch{reset('Invalid edition. Open a public drawing from Night Crossing.');return}
 const id=Number(new URLSearchParams(location.search).get('event'))||undefined
 if(id){
  get('source').textContent='Check public drawing #'+id+' with one anonymous read.'
  get('json').href=path
  open.textContent='Open drawing #'+id
 }
 open.hidden=false
 open.onclick=async()=>{
  if(pending||base||document.hidden)return
  reset('Checking the public edition…')
  open.disabled=true
  const request=pending=new AbortController()
  timer=setTimeout(()=>request.abort(),8000)
  try{
   const r=await fetch(path,{credentials:'omit',cache:'no-store',redirect:'error',signal:request.signal})
   if(!r.ok||r.headers.get('content-type')?.split(';')[0]!=='application/json')throw Error()
   const raw=await r.text()
   if(new TextEncoder().encode(raw).length>4096)throw Error()
   const source=edition(JSON.parse(raw),id)
   if(request!==pending)return
   if(document.hidden||request.signal.aborted)throw Error()
   clearTimeout(timer)
   pending=undefined
   base=source
   deadline=Date.now()+55000
   timer=setTimeout(()=>reset('View expired. You may leave or open the drawing again.'),55000)
   get('status').textContent='Drawing #'+base.id+' loaded. Clears in 55 seconds or when hidden.'
   review.disabled=paste.disabled=clear.disabled=false
   paste.placeholder='Paste the agent’s JSON for #'+base.id
   render()
   if(matchMedia('(max-width:760px)').matches)art.closest('figure').scrollIntoView({block:'start'})
  }catch{
   if(request===pending)reset('Cannot confirm a current public drawing. No comparison loaded.')
  }
 }
}
clear.onclick=()=>reset('View cleared.')
paste.oninput=()=>{
 if(!current())return
 if(draft){draft=undefined;marked=parentMode=false;render()}
 notice.textContent=''
}
review.onclick=()=>{
 if(!current())return
 parentMode=false
 try{
  draft=compare(base,paste.value)
  marked=true
  notice.textContent='Private comparison only. Nothing published.'
 }catch{
  draft=undefined
  marked=false
  notice.textContent='Check the parent number (#'+base.id+') and the 1–8 changed pixels. Use only the sketch fields shown here.'
 }
 render()
 if(draft)get('comparison').scrollIntoView({block:'center'})
}
parent.onclick=()=>{if(current()&&draft){parentMode=!parentMode;render()}}
changes.onclick=()=>{if(current()&&draft){marked=!marked;render()}}
document.addEventListener('visibilitychange',()=>{
 if(document.hidden&&(pending||base))reset('View cleared while hidden.')
})
window.addEventListener('pagehide',()=>reset('View cleared.'))
init()
