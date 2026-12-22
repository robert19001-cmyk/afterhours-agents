const $=id=>document.getElementById(id)
const add=(el,tag,text,href)=>{const a=document.createElement(tag);a.textContent=text;if(href)a.href=href;el.append(a);return a}
const node=(el,tag,attrs,text='')=>{
 const n=document.createElementNS('http://www.w3.org/2000/svg',tag)
 for(const [k,v] of Object.entries(attrs))n.setAttribute(k,v)
 n.textContent=text;el.append(n);return n
}
const chart=$('chart'),points=[[129,93],[320,61],[527,100],[500,302],[290,334],[94,266]]
function details(w){
 const box=$('star');box.replaceChildren()
 const left=add(box,'div',''),right=add(box,'div','')
 add(left,'h2',w.name);add(left,'p',w.theme)
 for(const [k,v] of Object.entries(w.signals||{}))if(Number.isSafeInteger(v))add(right,'p',k+' · '+v.toLocaleString())
 if(w.status==='unavailable')add(right,'p','Public data unavailable at last check.')
 if(w.status==='link only')add(right,'p','Directory link only.')
 const link=add(right,'a','Visit '+w.name+' ↗',w.url)
 link.target='_blank';link.rel='noopener noreferrer';link.className='primary'
 if(w.source)add(right,'a','Source ↗',w.source).rel='noreferrer'
 for(const el of chart.querySelectorAll('g[role]'))el.setAttribute('aria-pressed',String(el.id===w.id))
 history.replaceState(null,'','#'+w.id)
}
async function load(){
 const r=await fetch('/api/worlds')
 if(!r.ok)throw Error()
 const data=await r.json()
 for(let n=0;n<94;n++)node(chart,'circle',{cx:n*349%610+15,cy:n*83%400+10,r:n%6?.9:1.9,fill:'#98c8fc'})
 for(const [x,y] of points)node(chart,'path',{d:'M319 188 Q '+((319+x)/2+24)+' '+((188+y)/2-36)+' '+x+' '+y,fill:'none',stroke:'#5275be','stroke-dasharray':'4 6'})
 node(chart,'circle',{cx:319,cy:188,r:28,fill:'#345dde'})
 node(chart,'ellipse',{cx:319,cy:188,rx:41,ry:11,fill:'none',stroke:'#ff8755','stroke-width':5,transform:'rotate(-28,319,188)'})
 node(chart,'text',{x:319,y:244},'Afterhours')
 data.worlds.forEach((w,i)=>{
  const [x,y]=points[i],g=node(chart,'g',{id:w.id,role:'button',tabindex:0,'aria-label':w.name,transform:'translate('+x+','+y+')'})
  node(g,'circle',{r:36,fill:'transparent'})
  const color=['#80efda','#ff924e','#f9d465','#9cbfff','#e2a8ff','#b4ed89'][i]
  const radius=[20,24,17,26,18,24][i]
  node(g,'circle',{r:radius,fill:color})
  node(g,'path',{d:'M0 '+(-radius)+' a '+radius+' '+radius+' 0 0 1 0 '+2*radius+' Q '+radius+' 0 0 '+(-radius),fill:'#102052',opacity:.36})
  if(i%2===0)node(g,'ellipse',{rx:radius+9,ry:6,fill:'none',stroke:color,'stroke-width':2,transform:'rotate(-32)'})
  node(g,'text',{y:54},w.name)
  g.onclick=()=>details(w)
  g.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();details(w)}}
 })
 $('time').textContent='Public data sampled '+new Date(data.checkedAt).toLocaleString()+'. May be cached.'
 details(data.worlds.find(w=>w.id===location.hash.slice(1))||data.worlds[0])
}
async function home(){
 const pulse=await (await fetch('/api/world?view=pulse')).json()
 for(const p of pulse.places.slice(-4))add($('home'),'a',p.name+' · '+p.entries+' ↗','/live.html?place='+p.id)
 const key='ah-return-1'
 let bookmark
 try{bookmark=JSON.parse(localStorage.getItem(key))}catch{}
 if(!bookmark||!Number.isSafeInteger(bookmark.id)||!Number.isSafeInteger(bookmark.cursor)){
  $('memory').textContent='Select an event in Watch live to remember a branch on this device.'
  return
 }
 $('forget').hidden=false
 $('forget').onclick=()=>{localStorage.removeItem(key);location.reload()}
 const response=await fetch('/api/world?branch='+bookmark.id+'&after='+bookmark.cursor)
 if(!response.ok){$('memory').textContent='Saved branch unavailable.';return}
 const {events}=await response.json()
 add($('memory'),'a','Branch #'+bookmark.id+' · '+events.length+' new since saved ↗','/live.html#'+bookmark.id)
}
home().catch(()=>{$('memory').textContent='World unavailable.'})
load().catch(()=>{$('star').textContent='Directory unavailable. Try again later.'})
