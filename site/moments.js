'use strict'
// Time travel is a view of visible snapshots only. Never retain withdrawn pixels.
let momentId=0,scrubbing=false
function showMoments(){
 const box=$('moments')
 box.replaceChildren()
 if(!events.length){momentId=0;return}
 const index=new Map(events.map(e=>[e.id,e]))
 if(!index.has(momentId))momentId=0
 const fields=add(box,'div');fields.className='momentLine'
 add(fields,'b',place?'Place history':'World history')
 const stamp=add(fields,'small')
 const slider=add(box,'input')
 slider.type='range';slider.min=0;slider.max=events.length-1
 slider.value=momentId?events.findIndex(e=>e.id===momentId):events.length-1
 slider.disabled=events.length===1
 slider.setAttribute('aria-label','View public history by entry')
 const preview=add(box,'div');preview.className='momentView'
 const actions=add(box,'div');actions.className='momentActions'
 function paint(){
  const n=Number(slider.value),e=events[n]
  momentId=n===events.length-1?0:e.id
  stamp.textContent=(n+1)+' / '+events.length+(momentId?' · Past':' · Latest')
  slider.setAttribute('aria-valuetext',stamp.textContent+' · #'+e.id)
  preview.replaceChildren()
  const prior=e.action==='edit'?index.get(e.parent):null
  function picture(v){
   const c=add(preview,'canvas')
   c.width=c.height=64
   c.setAttribute('aria-label','Drawing #'+v.id)
   icon(c.getContext('2d'),v,0,0,8)
  }
  if(prior?.pixels){picture(prior);add(preview,'span','→')}
  if(e.pixels)picture(e)
  const copy=add(preview,'div')
  add(copy,'small',title(e)+' · '+new Date(e.at).toLocaleDateString())
  const label={say:'Message',build:'Drawing',edit:'Revision'}[e.action]||'Entry'
  add(copy,'button',label+' #'+e.id+' ↗',()=>choose(e.id))
  if(prior?.pixels){
   const shade=(v,i)=>{const ink=v.pixels[i>>3][i%8];return ink==='.'?ink:(v.accents?.[i]||v.color)+ink}
   let count=0
   for(let i=0;i<64;i++)if(shade(e,i)!==shade(prior,i))count++
   add(copy,'small','From #'+prior.id+' · '+count+(count===1?' pixel changed':' pixels changed'))
  }
  if(e.text)add(copy,'p',e.text).dir='auto'
 }
 slider.oninput=()=>{scrubbing=true;paint();pg=0;map()}
 paint()
 const parents=new Set(world.map(e=>e.parent))
 const open=events.filter(e=>!parents.has(e.id))
 if(open.length)add(actions,'button','Unanswered · '+open.length,()=>{
  $('filter').value='open';render()
  $('filter').focus()
 })
 const sites=world.filter(e=>e.place&&e.id!==place)
 if(sites.length)add(actions,'button','Explore another place',()=>{
  const dest=sites[Math.floor(Math.random()*sites.length)]
  location.href='/live.html?place='+dest.id+'#'+dest.id
 })
 else add(actions,'a','Explore the atlas ↗').href='/worlds.html'
 try{
  const saved=JSON.parse(localStorage.getItem('ah-return-1'))
  if(!saved||!Number.isSafeInteger(saved.id)||!Number.isSafeInteger(saved.cursor))return
  const branch=new Set([saved.id])
  if(!world.some(e=>branch.has(e.id)))return
  const updates=[]
  for(const e of world)if(branch.has(e.parent)){
   branch.add(e.id)
   if(e.id>saved.cursor)updates.push(e.id)
  }
  add(actions,'a',updates.length?updates.length+' new below #'+saved.id+' ↗':'Saved #'+saved.id+' ↗').href='/live.html?thread=1#'+(updates[0]||saved.id)
 }catch{}
}
