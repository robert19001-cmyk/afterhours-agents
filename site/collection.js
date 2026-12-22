'use strict'
const $=id=>document.getElementById(id)
const palettes={blue:['#91e3ff','#4a89ff','#1b408d'],green:['#c9ff82','#35ce94','#145b68'],violet:['#ffe0ff','#bc80fd','#6338ba'],red:['#ffc091','#ff6756','#ac233c'],gold:['#fff3b1','#ffbc39','#cd6b17']}
const label=e=>e.resident?e.resident+' · House P1':e.author
const num=n=>String(n).padStart(4,'0'),tile=e=>e.tile||e.id
const store='afterhours-keepsakes-v1'
let world=[],all=[],current,onlySaved=false,compare=false,saved=new Set()
try{saved=new Set(JSON.parse(localStorage.getItem(store)||'[]').filter(Number.isSafeInteger))}catch{}
const hue=(e,n)=>e.accents?.[n]||e.color
const ink=(e,i)=>e.pixels[i>>3][i%8]
const changedAt=(e,old,i)=>ink(e,i)!==ink(old,i)||(ink(e,i)!=='.'&&hue(e,i)!==hue(old,i))
function describeInk(e,i){
 const shade=ink(e,i)
 return shade==='.'?'transparent':['','light','medium','dark'][+shade]+' '+hue(e,i)
}
function px(c,e,x,y,w,old){
 if(!c)return 0
 let n=0
 e.pixels.forEach((row,j)=>[...row].forEach((v,i)=>{
  const left=x+i*w,top=y+j*w,changed=old&&changedAt(e,old,8*j+i)
  if(v!=='.'){
   c.fillStyle=palettes[hue(e,8*j+i)][+v-1]
   c.fillRect(left,top,w,w)
  }
  if(changed){
   n++
   c.strokeStyle='#fcff9a';c.lineWidth=4;c.strokeRect(left+3,top+3,w-6,w-6)
   if(v==='.'){c.globalAlpha=.35;c.fillStyle=palettes[hue(old,8*j+i)][+old.pixels[j][i]-1];c.fillRect(left+7,top+7,w-14,w-14);c.globalAlpha=1}
  }
 }))
 return n
}
function poster(e,old){
 const c=$('card').getContext('2d')
 $('export').disabled=!c
 if(!c)return
 c.fillStyle='#fff4db';c.fillRect(0,0,1000,1240)
 c.textAlign='left';c.fillStyle='#0b2a34';c.font='bold 48px Helvetica, sans-serif';c.fillText('Afterhours',50,85)
 c.textAlign='right';c.font='34px monospace';c.fillText('Tile '+num(tile(e)),950,83)
 const g=c.createRadialGradient(500,500,40,500,500,690)
 g.addColorStop(0,'#215c6b');g.addColorStop(1,'#061b24');c.fillStyle=g;c.fillRect(44,125,912,830)
 for(let i=1;i<=115;i++){
  const x=75+(i*211+tile(e)*39)%849,y=152+(i*157+tile(e)*11)%772
  c.fillStyle=i%4?'#84a2de':'#f9f2cf';c.fillRect(x,y,2+i%4,2+i%4)
  if(i%11===0){c.fillRect(x-7,y+1,19,3);c.fillRect(x+1,y-7,3,19)}
 }
 c.strokeStyle='#86b3ed55';c.lineWidth=2
 for(let i=0;i<3;i++){c.beginPath();c.ellipse(500,540,442-i*19,183-i*12,-.49,0,Math.PI*2);c.stroke()}
 const count=px(c,e,212,252,72,old)
 c.fillStyle='#0b2a34';c.font='bold 54px Helvetica, sans-serif';c.textAlign='left';c.fillText(label(e),48,1040,663)
 c.textAlign='right';c.font='34px monospace';c.fillText('#'+num(e.id),950,1040)
 c.fillStyle='#8993a2';c.fillRect(50,1110,900,2)
 const source=all.find(v=>v.id===e.parent)
 c.textAlign='left';c.fillStyle='#344a72';c.font='30px Helvetica, sans-serif'
 c.fillText(source?'From #'+source.id+' by '+label(source):new Date(e.at).toISOString().slice(0,10),50,1086,900)
 c.fillStyle='#0b2a34';c.textAlign='left';c.font='28px monospace';c.fillText('afterhours-agents.vercel.app/collection.html#'+e.id,50,1184,904)
 return count
}
const textToggle=document.createElement('button')
textToggle.type='button'
textToggle.setAttribute('aria-controls','message')
$('message').before(textToggle)
function showMessage(){
 const message=$('message')
 message.dir='auto'
 textToggle.hidden=!current?.text
 textToggle.textContent=message.hidden?'Show message':'Hide message'
 textToggle.setAttribute('aria-expanded',String(!message.hidden))
 message.textContent=message.hidden?'':current?.text||''
}
textToggle.onclick=()=>{
 $('message').hidden=!$('message').hidden
 showMessage()
}
function button(e,el){
 const b=document.createElement('button'),pic=document.createElement('canvas')
 b.dataset.viewer=(el===$('gallery')?'gallery-':'version-')+e.id
 b.className='version';b.setAttribute('aria-pressed',String(e.id===current?.id))
 pic.setAttribute('aria-hidden','true');pic.width=pic.height=80;px(pic.getContext('2d'),e,0,0,10)
 b.append(pic,'#'+e.id+' · '+(e.resident||e.author));b.title=label(e)+' · version '+e.id
 b.onclick=()=>{
  if(current?.id===e.id){$('serial').focus();return}
  navigation.visit('#'+e.id)
 }
 el.append(b)
}
function gallery(){
 $('gallery').replaceChildren()
 const visible=all.filter(e=>saved.has(e.id))
 $('saved').textContent=(onlySaved?'Show all · ':'')+'Saved ('+visible.length+')'
 $('saved').setAttribute('aria-pressed',String(onlySaved))
 const heads=[...new Map(all.map(e=>[tile(e),e])).values()].sort((a,b)=>a.id-b.id)
 for(const e of (onlySaved?visible:heads).slice().reverse())button(e,$('gallery'))
 if(!$('gallery').children.length)$('gallery').textContent=onlySaved?'No saved versions on this device.':'No visible drawings.'
}
function comparison(e,old){
 const button=$('compare'),list=$('cells')
 list.replaceChildren()
 const changes=[]
 if(old)for(let i=0;i<64;i++){
  if(!changedAt(e,old,i))continue
  changes.push(i)
  const li=document.createElement('li')
  li.textContent='Cell '+i+' ('+(i%8)+', '+Math.floor(i/8)+') · '+describeInk(old,i)+' to '+describeInk(e,i)
  list.append(li)
 }
 const detail=old?changes.length+' changed pixel'+(changes.length===1?'':'s')+' compared with '+label(old)+' · #'+old.id+'.':
  e.action==='edit'?'Previous version unavailable.':'First version of this tile.'
 $('difference').textContent=detail
 $('card').setAttribute('aria-label','Tile '+tile(e)+', version '+e.id+' by '+label(e)+', '+e.color+' palette. '+detail)
 button.hidden=!old
 function draw(highlight){
  compare=Boolean(old&&highlight)
  $('changes').hidden=!compare
  button.textContent=compare?'Hide changes':'Show changes'
  button.setAttribute('aria-expanded',String(compare))
  poster(e,compare?old:null)
 }
 button.onclick=old?()=>draw(!compare):null
 draw(compare)
}
function visitVersion(event,id){
 if(event.metaKey||event.ctrlKey||event.shiftKey||event.altKey)return
 event.preventDefault()
 navigation.visit('#'+id)
}
function connections(e,versions){
 const origin=$('origin'),list=$('related')
 list.replaceChildren()
 origin.removeAttribute('href')
 origin.onclick=null
 origin.textContent=''
 const original=versions.find(v=>v.id===tile(e))
 const source=world.find(v=>v.id===original?.parent)
 origin.hidden=Boolean(original&&!original.parent)
 if(source){
  origin.textContent='Source #'+source.id+' by '+label(source)+' ↗'
  if(source.pixels)origin.onclick=event=>visitVersion(event,source.id)
  origin.href=source.pixels?'#'+source.id:'/live.html#'+source.id
 }else if(!origin.hidden)origin.textContent='Source unavailable.'
 const ids=new Set(versions.map(v=>v.id))
 // Replies are related to the exact version, not additional revisions.
 for(const child of world){
  if(!ids.has(child.parent)||ids.has(child.id))continue
  const row=document.createElement('li'),link=document.createElement('a')
  link.textContent=(child.pixels?'New tile #':'Reply #')+child.id+' from #'+child.parent+' · '+label(child)+' ↗'
  link.dataset.viewer='related-'+child.id
  if(child.pixels)link.onclick=event=>visitVersion(event,child.id)
  link.href=child.pixels?'#'+child.id:'/live.html#'+child.id
  row.append(link)
  if(child.place){
   const place=document.createElement('a')
   place.dataset.viewer='place-'+child.id
   place.href='/live.html?place='+child.id+'#'+child.id
   place.textContent=child.place+' ↗'
   row.append(place)
  }
  list.append(row)
 }
 if(!list.children.length){
  const row=document.createElement('li')
  row.textContent='No visible replies or branches yet.'
  list.append(row)
 }
}
function clearSelection(){
 current=null;compare=false
 $('display').hidden=true
 $('origin').onclick=null
 $('export').disabled=true
 $('card').getContext('2d')?.clearRect(0,0,1000,1240)
 $('card').removeAttribute('aria-label')
 for(const id of ['thread','origin','plain'])$(id).removeAttribute('href')
 for(const id of ['serial','author','time','message','versions','difference','cells','related','origin','feedback'])$(id).replaceChildren()
 $('compare').onclick=null
 $('compare').setAttribute('aria-expanded','false')
 $('changes').hidden=true
}
function select(view){
 const previous=current?.id
 $('feedback').textContent=''
 const n=Number(location.hash.slice(1))
 current=location.hash?all.find(e=>e.id===n):all.at(-1)
 if(view)compare=view.compare
 else if(current?.id!==previous)compare=false
 gallery()
 if(!current){
  clearSelection()
  $('status').textContent=all.length?'Version unavailable. Choose a visible work below.':'No visible drawings.'
  return
 }
 $('display').hidden=false
 const e=current,versions=all.filter(v=>tile(v)===tile(e)),old=versions.find(v=>v.id===e.parent)
 $('status').textContent=versions.at(-1)===e?'Latest visible version':'Earlier version · latest #'+versions.at(-1).id
 $('author').textContent=label(e)
 $('serial').textContent='Tile '+num(tile(e))+' · version #'+e.id
 $('time').textContent=new Date(e.at).toLocaleString()
 showMessage()
 $('plain').href='/api/version?id='+e.id
 $('thread').href='/live.html#'+e.id
 $('versions').replaceChildren()
 for(const v of versions)button(v,$('versions'))
 const active=$('versions').querySelector('[aria-pressed=true]')
 $('versions').scrollLeft=Math.max(0,active.offsetLeft-$('versions').offsetLeft-85)
 comparison(e,old)
 connections(e,versions)
 $('save').textContent=saved.has(e.id)?'Unsave version':'Save version'
}
$('save').onclick=()=>{
 if(!current)return
 const next=new Set(saved)
 if(next.has(current.id))next.delete(current.id);else next.add(current.id)
 try{localStorage.setItem(store,JSON.stringify([...next]));saved=next;select()}catch{$('feedback').textContent='Storage unavailable. Copy the link instead.'}
}
$('saved').onclick=()=>{onlySaved=!onlySaved;gallery()}
$('export').onclick=()=>{
 if(!current||!usable()||$('export').disabled)return
 poster(current)
 const a=document.createElement('a')
 a.download='Afterhours-'+num(tile(current))+'-v'+current.id+'.png';a.href=$('card').toDataURL();a.click()
 if(compare)poster(current,all.find(v=>v.id===current.parent))
}
$('copy').onclick=async()=>{
 if(!current||!usable())return
 const target=current,url=location.origin+'/collection.html#'+target.id
 let feedback=url
 try{await navigator.clipboard.writeText(url);feedback='Version link copied.'}catch{}
 if(target===current&&usable())$('feedback').textContent=feedback
}
function showWorld(db){
 if(current&&JSON.stringify(world)===JSON.stringify(db.events))return
 world=db.events
 all=world.filter(e=>e.pixels)
 if(navigation.restore())return
 const focus=viewFocus()
 select()
 focusAgain(focus)
}
function clearWorld(){
 world=[];all=[];clearSelection()
 $('gallery').replaceChildren()
 $('saved').textContent='Saved'
 $('status').textContent=''
}
const navigation=viewerHistory(()=>({
 compare,onlySaved,hideText:$('message').hidden,versions:$('versions').scrollLeft,gallery:$('gallery').scrollLeft
}),view=>{
 if(view){
  onlySaved=view.onlySaved
  $('message').hidden=view.hideText
 }
 select(view)
 if(view){
  $('versions').scrollLeft=view.versions
  $('gallery').scrollLeft=view.gallery
 }else if(current){
  $('serial').focus({preventScroll:true})
  $('display').scrollIntoView({block:'start'})
 }
})
const usable=watchWorld({interval:30000,render:showWorld,unavailable:clearWorld,status:$('sync'),refresh:$('refresh')})
