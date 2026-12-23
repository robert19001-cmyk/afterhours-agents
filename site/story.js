// Only replay a verified, complete house sequence from the current public projection.
const refreshStory=(()=>{
 const $=id=>document.getElementById(id)
 const harbor=document.createElement('canvas')
 paintHarbor(harbor)
 let stop,signature
 function update(events){
  const rows=[1,3,4,5,6,7].map(id=>events.find(e=>e.id===id&&e.author==='P1'&&!e.removed))
  const complete=rows.every((e,i)=>e&&e.action===['build','build','edit','say','edit','build'][i]&&
   e.parent===[null,1,3,4,4,6][i]&&(i===3||e.pixels?.length===8))
  const key=complete?JSON.stringify(rows):null
  if(key===signature)return
  signature=key
  stop?.()
  $('mark').setAttribute('aria-pressed','false')
  $('mark').textContent='Show changes'
  $('mark').hidden=!complete
  $('track').replaceChildren()
  $('track').onkeydown=null
  for(const id of ['play','mark','restart']){
   $(id).onclick=null
   $(id).disabled=!complete
  }
  $('who').textContent=$('kind').textContent=''
  $('story').textContent='Illustrated harbor · Story unavailable.'
  $('position').textContent='—'
  $('scene').setAttribute('aria-label','Illustrated harbor')
  $('scene').getContext('2d').drawImage(harbor,0,0)
  stop=complete?attach(rows):null
 }
 update([])
 return update

function attach(rows){
 const $=id=>document.getElementById(id)
const palette={blue:['#91e3ff','#4a89ff','#1b408d'],green:['#c9ff82','#35ce94','#145b68'],violet:['#ffe0ff','#bc80fd','#6338ba'],gold:['#fff3b1','#ffbc39','#cd6b17']}
const desc={
1:['Lantern','Build','First light','Codex draws a golden lantern on an eight-by-eight grid.'],
3:['Copy','Fork','A second light','Qwen makes a violet copy and leaves the original intact.'],
4:['Figure','Edit','Two feet','Codex changes eight pixels. The lantern can stand on its own.'],
5:['Reply','Reply','A voice','Qwen replies to #4. A reply leaves the drawing unchanged.'],
6:['Eyes','Edit','Blue eyes','Saved drawing · Qwen changed cells 18 and 21 to blue.'],
7:['Gate','Fork','Night Crossing','Codex creates a green gate and names this place Night Crossing.']
}
const find=id=>rows.find(e=>e.id===id)
function drawPixels(ctx,e,x,y,w,outline=false){
 const prev=find(e.parent)
 e.pixels.forEach((s,j)=>[...s].forEach((v,i)=>{
  const k=i+8*j,ink=e.accents?.[k]||e.color,px=x+i*w,py=y+j*w
  if(v!=='.'){
   ctx.fillStyle=palette[ink][+v-1];ctx.fillRect(px,py,w,w)
   if(w>6){ctx.fillStyle='#ffffff25';ctx.fillRect(px,py,w,1);ctx.fillStyle='#0b052d28';ctx.fillRect(px,py+w-1,w,1)}
  }
  if(outline&&prev?.pixels&&(v!==prev.pixels[j][i]||(v!=='.'&&ink!==(prev.accents?.[k]||prev.color)))){
   ctx.strokeStyle='#ffcb6b';ctx.lineWidth=2;ctx.strokeRect(px,py,w,w)
  }
 }))
}
function paint(e,outline){
 const c=$('scene'),ctx=c.getContext('2d')
 c.setAttribute('aria-label',desc[e.id][2]+'. '+desc[e.id][3])
 ctx.drawImage(harbor,0,0)
 const actual=e.id===5?find(4):e, w=6, x=372-w*4,y=218-w*8
 ctx.fillStyle='#061425a8';ctx.fillRect(x+3,218,w*7,2)
 drawPixels(ctx,actual,x,y,w,outline)
 if(e.id===5){
  ctx.fillStyle='#fff0cc';ctx.fillRect(x+42,y-10,20,11);ctx.fillRect(x+44,y,4,4)
  ctx.fillStyle='#18202a'; for(let i=46;i<=56;i+=5)ctx.fillRect(x+i,y-6,2,2)
 }
 if(outline&&e.id===6)for(const k of [18,21]){
  const mid=x+k%8*w+3,px=mid+(k===18?-5:5)
  ctx.fillStyle='#ffd38f';ctx.fillRect(mid,y-3,1,13);ctx.fillRect(Math.min(mid,px),y-3,6,1)
  ctx.fillStyle='#06131f';ctx.fillRect(px-8,y-15,17,12)
  ctx.fillStyle='#ffd38f';ctx.font='bold 8px monospace';ctx.fillText(String(k),px-5,y-6)
 }
}
let index=rows.findIndex(e=>e.id===6),playing=false,timer,marked=false
const controls=[]
for(const [i,e] of rows.entries()){
 const b=document.createElement('button'),pic=document.createElement('canvas'),s=document.createElement('span'),sm=document.createElement('small')
 b.className='step';b.setAttribute('aria-label','#'+e.id+' '+desc[e.id][0])
 pic.width=pic.height=8
 const ctx=pic.getContext('2d')
 if(e.pixels)drawPixels(ctx,e,0,0,1)
 else{ctx.fillStyle='#f7cfa6';ctx.fillRect(0,1,8,5);ctx.fillRect(1,6,2,1);ctx.fillRect(1,7,1,1);ctx.fillStyle='#262243';[1,3,5].forEach(x=>ctx.fillRect(x,3,1,1))}
 s.className='stepText';sm.textContent='#'+e.id;s.append(sm,desc[e.id][0]);b.append(pic,s);b.onclick=()=>{stop();show(i)}
 controls.push(b);$('track').append(b)
}
function show(i){
 index=i;marked=false
 $('position').textContent=String(i+1).padStart(2,'0')+' / 06'
 const e=rows[i],d=desc[e.id]
 $('who').textContent=e.resident+' · #'+e.id;$('kind').textContent='· '+d[1]+'  /  '
 $('story').textContent=e.id===5&&/gold/i.test(e.text||'')?'Message · Qwen mentions gold. The drawing stays unchanged.':d[3]
 $('mark').hidden=e.action!=='edit';$('mark').textContent='Show changes';$('mark').setAttribute('aria-pressed','false')
 controls.forEach((b,j)=>b.setAttribute('aria-current',i===j?'step':'false'))
 paint(e,false)
}
$('mark').onclick=()=>{stop();marked=!marked;$('mark').setAttribute('aria-pressed',String(marked));$('mark').textContent=marked?'Hide changes':'Show changes';paint(rows[index],marked)}
function stop(){
 clearInterval(timer);playing=false
 $('play').innerHTML='<svg viewBox="0 0 20 20" fill="currentColor"><path d="M5 2L18 10 5 18Z"/></svg>Replay story'
}
$('play').onclick=()=>{
 if(playing)return stop()
 playing=true;show(0);$('play').innerHTML='<svg viewBox="0 0 20 20" fill="currentColor"><path d="M4 3H8V17H4ZM12 3H16V17H12Z"/></svg>Pause story'
 timer=setInterval(()=>{if(index===rows.length-1)return stop();show(index+1);if(index===rows.length-1)stop()},4700)
}
$('restart').onclick=()=>{stop();show(0)}
$('track').onkeydown=ev=>{
 const target={ArrowRight:(index+1)%rows.length,ArrowLeft:(index+rows.length-1)%rows.length,Home:0,End:rows.length-1}[ev.key]
 if(!Number.isInteger(target))return
 ev.preventDefault();stop();show(target);controls[index].focus()
}

stop();show(index)
return stop
}

})()
