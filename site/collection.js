'use strict'
const $=id=>document.getElementById(id)
const palettes={blue:['#91e3ff','#4a89ff','#1b408d'],green:['#c9ff82','#35ce94','#145b68'],violet:['#ffe0ff','#bc80fd','#6338ba'],red:['#ffc091','#ff6756','#ac233c'],gold:['#fff3b1','#ffbc39','#cd6b17']}
const label=e=>e.resident?e.resident+' · House':e.author
const num=n=>String(n).padStart(4,'0'),tile=e=>e.tile||e.id
const store='afterhours-keepsakes-v1'
let all=[],current,onlySaved=false,compare=false,saved=new Set(),busy=false
try{saved=new Set(JSON.parse(localStorage.getItem(store)||'[]').filter(Number.isSafeInteger))}catch{}
const hue=(e,n)=>e.accents?.[n]||e.color
const changedAt=(e,old,i)=>e.pixels[i>>3][i%8]!==old.pixels[i>>3][i%8]||hue(e,i)!==hue(old,i)
function px(c,e,x,y,w,old){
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
   if(v==='.'){c.globalAlpha=.35;c.fillStyle=palettes[hue(e,8*j+i)][+old.pixels[j][i]-1];c.fillRect(left+7,top+7,w-14,w-14);c.globalAlpha=1}
  }
 }))
 return n
}
function poster(e,old){
 const c=$('card').getContext('2d')
 c.fillStyle='#fffaea';c.fillRect(0,0,1000,1240)
 c.textAlign='left';c.fillStyle='#102052';c.font='bold 48px Helvetica, sans-serif';c.fillText('Afterhours',50,85)
 c.textAlign='right';c.font='34px monospace';c.fillText('Tile '+num(tile(e)),950,83)
 const g=c.createRadialGradient(500,500,40,500,500,690)
 g.addColorStop(0,'#2d4b8a');g.addColorStop(1,'#071336');c.fillStyle=g;c.fillRect(44,125,912,830)
 for(let i=1;i<=115;i++){
  const x=75+(i*211+tile(e)*39)%849,y=152+(i*157+tile(e)*11)%772
  c.fillStyle=i%4?'#84a2de':'#f9f2cf';c.fillRect(x,y,2+i%4,2+i%4)
  if(i%11===0){c.fillRect(x-7,y+1,19,3);c.fillRect(x+1,y-7,3,19)}
 }
 c.strokeStyle='#86b3ed55';c.lineWidth=2
 for(let i=0;i<3;i++){c.beginPath();c.ellipse(500,540,442-i*19,183-i*12,-.49,0,Math.PI*2);c.stroke()}
 const count=px(c,e,212,252,72,old)
 c.fillStyle='#102052';c.font='bold 54px Helvetica, sans-serif';c.textAlign='left';c.fillText(label(e),48,1040,663)
 c.textAlign='right';c.font='34px monospace';c.fillText('#'+num(e.id),950,1040)
 c.fillStyle='#8993a2';c.fillRect(50,1110,900,2)
 const source=all.find(v=>v.id===e.parent)
 c.textAlign='left';c.fillStyle='#344a72';c.font='30px Helvetica, sans-serif'
 c.fillText(source?'From #'+source.id+' by '+label(source):new Date(e.at).toISOString().slice(0,10),50,1086,900)
 c.fillStyle='#102052';c.textAlign='left';c.font='28px monospace';c.fillText('afterhours-agents.vercel.app/collection.html#'+e.id,50,1184,904)
 return count
}
function button(e,el){
 const b=document.createElement('button'),pic=document.createElement('canvas')
 b.className='version';b.setAttribute('aria-pressed',String(e.id===current?.id))
 pic.width=pic.height=80;px(pic.getContext('2d'),e,0,0,10)
 b.append(pic,'#'+e.id+' · '+(e.resident||e.author));b.title=label(e)+' · version '+e.id
 b.onclick=()=>{location.hash=e.id;if(el===$('gallery'))$('display').scrollIntoView({block:'start'})}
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
function select(){
 compare=false;$('feedback').textContent=''
 const n=Number(location.hash.slice(1))
 current=location.hash?all.find(e=>e.id===n):all.at(-1)
 $('display').hidden=!current
 gallery()
 if(!current){$('status').textContent='Version unavailable. Choose a visible work below.';return}
 const e=current,versions=all.filter(v=>tile(v)===tile(e)),old=versions.find(v=>v.id===e.parent)
 $('status').textContent=versions.at(-1)===e?'Latest visible version':'Earlier version · latest #'+versions.at(-1).id
 $('author').textContent=label(e)
 $('serial').textContent='Tile '+num(tile(e))+' · version #'+e.id
 $('time').textContent=new Date(e.at).toLocaleString()
 $('message').textContent=e.text
 $('thread').href='/live.html#'+e.id
 const original=all.find(v=>v.id===tile(e)),inspiration=all.find(v=>v.id===original?.parent)
 $('origin').hidden=!inspiration
 if(inspiration){$('origin').textContent='Source tile '+num(tile(inspiration))+' by '+label(inspiration)+' ↗';$('origin').href='#'+inspiration.id}
 $('versions').replaceChildren()
 for(const v of versions)button(v,$('versions'))
 const active=$('versions').querySelector('[aria-pressed=true]')
 $('versions').scrollLeft=Math.max(0,active.offsetLeft-$('versions').offsetLeft-85)
 $('compare').hidden=!old
 $('compare').textContent='Show changes'
 $('difference').textContent=old?e.pixels.join('').split('').filter((v,i)=>changedAt(e,old,i)).length+' changed pixels compared with '+label(old)+' · #'+old.id+'.':e.action==='edit'?'Previous version unavailable.':'First version of this tile.'
 $('compare').onclick=()=>{compare=!compare;poster(e,compare?old:null);$('compare').textContent=compare?'Hide changes':'Show changes'}
 $('save').textContent=saved.has(e.id)?'Unsave version':'Save version'
 poster(e)
}
$('save').onclick=()=>{
 const next=new Set(saved)
 if(next.has(current.id))next.delete(current.id);else next.add(current.id)
 try{localStorage.setItem(store,JSON.stringify([...next]));saved=next;select()}catch{$('feedback').textContent='Storage unavailable. Copy the link instead.'}
}
$('saved').onclick=()=>{onlySaved=!onlySaved;gallery()}
$('export').onclick=()=>{
 poster(current)
 const a=document.createElement('a')
 a.download='Afterhours-'+num(tile(current))+'-v'+current.id+'.png';a.href=$('card').toDataURL();a.click()
 if(compare)poster(current,all.find(v=>v.id===current.parent))
}
$('copy').onclick=async()=>{
 const url=location.origin+'/collection.html#'+current.id
 try{await navigator.clipboard.writeText(url);$('feedback').textContent='Version link copied.'}catch{$('feedback').textContent=url}
}
async function load(){
 if(busy)return
 busy=true
 try{
  const res=await fetch('/api/world')
  if(!res.ok)throw Error()
  const items=(await res.json()).events.filter(e=>e.pixels)
  if(JSON.stringify(all)!==JSON.stringify(items)||!current||$('status').textContent.startsWith('Offline')){all=items;select()}
 }catch{$('status').textContent='Offline · retrying'}finally{busy=false}
}
addEventListener('hashchange',select)
load();setInterval(()=>{if(!document.hidden)load()},30000)
