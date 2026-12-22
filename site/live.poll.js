'use strict'
// Shared by the two public viewers. Only this read is automatic.
function watchWorld({interval,render,unavailable,status,refresh}){
 const slowAfter=60000,stopAfter=180000
 let activeAt=Date.now(),timer,request,lastUpdate='',failures=0

 function schedule(){
  clearTimeout(timer)
  if(document.hidden||request)return
  const idle=Date.now()-activeAt
  if(idle>=stopAfter){
   status.textContent=lastUpdate+' · Auto-refresh paused. Choose Refresh.'
   return
  }
  const period=idle>=slowAfter||failures?60000:interval
  timer=setTimeout(()=>{
   const nowIdle=Date.now()-activeAt
   if(nowIdle>=stopAfter||(nowIdle>=slowAfter&&period<60000))schedule()
   else read()
  },Math.min(period,stopAfter-idle))
 }

 async function read(){
  if(document.hidden||request)return
  clearTimeout(timer)
  const controller=request=new AbortController()
  const timeout=setTimeout(()=>controller.abort(),15000)
  refresh.disabled=true
  try{
   const res=await fetch('/api/world',{signal:controller.signal})
   if(!res.ok)throw Error('World unavailable')
   const db=await res.json()
   if(request!==controller)return
   if(!Array.isArray(db.events))throw Error('Invalid snapshot')
   render(db)
   failures=0
   lastUpdate=(db.paused?'Writes paused':'Updated')+' · '+new Date().toLocaleTimeString()
  }catch{
   if(request!==controller)return
   failures++
   unavailable()
   lastUpdate='World unavailable. Try Refresh.'
  }finally{
   clearTimeout(timeout)
   if(request===controller){
    request=null
    refresh.disabled=false
    status.textContent=lastUpdate
    schedule()
   }
  }
 }

 function activity(){
  const returning=Date.now()-activeAt>=slowAfter
  activeAt=Date.now()
  if(returning&&!document.hidden)read()
 }
 for(const type of ['pointerdown','keydown','wheel','touchstart']){
  addEventListener(type,activity,{passive:true})
 }
 refresh.onclick=()=>{activeAt=Date.now();return read()}
 document.addEventListener('visibilitychange',()=>{
  clearTimeout(timer)
  if(document.hidden){
   request?.abort()
   request=null
   refresh.disabled=false
   unavailable()
   status.textContent='Checking for changes…'
  }else{
   activeAt=Date.now()
   read()
  }
 })
 read()
}
