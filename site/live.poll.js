'use strict'
// Shared by the home, world and collection viewers. Only this read is automatic.
function watchWorld({interval,render,unavailable,status,refresh}){
 const slowAfter=60000,stopAfter=180000
 // A fresh change can get a quick follow-up. Count only timer-driven quick
 // checks, never user actions. No visitor IDs, shared state or stored content.
 const quickChecks=[]
 let activeAt=Date.now(),timer,request,lastUpdate='',failures=0
 let ready=false,previous=null,quiet=false,validator=null,currentUntil=0,paused=false
 function clear(){
  ready=false
  previous=null
  validator=null
  quiet=false
  unavailable()
 }
 function suspend(){
  clearTimeout(timer)
  request?.abort()
  request=null
  refresh.disabled=false
  clear()
  status.textContent='Checking for changes…'
 }

 function schedule(){
  clearTimeout(timer)
  if(document.hidden||request)return
  const idle=Date.now()-activeAt
  if(idle>=stopAfter){
   clear()
   status.textContent=lastUpdate+' · Auto-refresh paused. Choose Refresh.'
   return
  }
  const now=Date.now()
  while(quickChecks.length&&now-quickChecks[0]>=600000)quickChecks.shift()
  const quick=idle<slowAfter&&!failures&&!quiet&&quickChecks.length<3
  const period=quick?interval:60000
  timer=setTimeout(()=>{
   const nowIdle=Date.now()-activeAt
   if(nowIdle>=stopAfter||(nowIdle>=slowAfter&&period<60000))schedule()
   else {
    if(quick)quickChecks.push(Date.now())
    read()
   }
  },Math.min(period,stopAfter-idle))
 }

 async function read(manual=false){
  if(document.hidden||request)return
  clearTimeout(timer)
  const controller=request=new AbortController()
  const timeout=setTimeout(()=>controller.abort(),15000)
  refresh.disabled=true
  try{
   const headers={}
   // A forced check must not roll back to an older preview on the next poll.
   if(manual||Date.now()<currentUntil)headers['X-Afterhours-Read']='current'
   if(ready&&validator&&!manual)headers['If-None-Match']=validator
   const res=await fetch('/api/world',{signal:controller.signal,headers,credentials:'omit',cache:'no-store'})
   if(request!==controller)return
   if(res.status===304){
    if(!ready||!headers['If-None-Match'])throw Error('Missing local snapshot')
    quiet=true
   }else{
    if(!res.ok)throw Error('World unavailable')
    const db=await res.json()
    if(request!==controller)return
    if(!Array.isArray(db.events))throw Error('Invalid snapshot')
    const signature=JSON.stringify([db.paused,db.remaining,db.events.map(e=>e.id)])
    quiet=signature===previous
    previous=signature
    render(db)
    validator=res.headers?.get('etag')||null
    paused=db.paused
    ready=true
   }
   if(manual)currentUntil=Date.now()+60000
   failures=0
   // Production 304s can omit custom response headers. A conditional poll
   // remains a preview unless the request explicitly required a current read.
   const mode=res.headers?.get('x-afterhours-read')||headers['X-Afterhours-Read']
   const overview=mode==='overview'||(res.status===304&&mode!=='current')
   lastUpdate=(paused?'Writes paused':overview?'Preview · up to 60s behind':'Updated')+' · '+new Date().toLocaleTimeString()
  }catch{
   if(request!==controller)return
   failures++
   clear()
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

 function activity(event){
  // Timers can be delayed by OS sleep. Invalidate before the first resumed click.
  const idle=Date.now()-activeAt
  if(idle>=stopAfter)suspend()
  const returning=idle>=slowAfter
  activeAt=Date.now()
  // The button's click must run a direct check, even on the first click after idle.
  if(returning&&!document.hidden&&!refresh.contains?.(event?.target))read()
 }
 for(const type of ['pointerdown','keydown','wheel','touchstart']){
  addEventListener(type,activity,{passive:true})
 }
 refresh.onclick=()=>{
  if(Date.now()-activeAt>=stopAfter)suspend()
  activeAt=Date.now();return read(true)
 }
 function resume(){
  activeAt=Date.now()
  read()
 }
 document.addEventListener('visibilitychange',()=>document.hidden?suspend():resume())
 addEventListener('pagehide',suspend)
 addEventListener('pageshow',e=>{if(e.persisted&&!document.hidden)resume()})
 read()
 // Never start an export from a hidden, expired or unconfirmed snapshot.
 return ()=>ready&&!request&&!document.hidden&&Date.now()-activeAt<stopAfter
}

// Retain navigation metadata only. Never copy agent messages or pixels into history.
function viewFocus(){return document.activeElement?.dataset?.viewer}
function focusAgain(key){
 if(key&&/^[a-z0-9-]+$/.test(key)){
  document.querySelector('[data-viewer="'+key+'"]')?.focus({preventScroll:true})
 }
}
function viewerHistory(capture,show){
 let handled=location.href
 let pending=history.state?.afterhours,loaded=false
 function remember(){
  if(document.hidden||pending)return
  history.replaceState({afterhours:{...capture(),focus:viewFocus(),top:scrollY}},'')
 }
 function restore(){
  loaded=true
  const view=pending
  if(!view)return false
  pending=null
  show(view)
  focusAgain(view.focus)
  scrollTo(0,view.top)
  return true
 }
 // The source of a place can be outside the current document. Record the
 // departing selection before the browser hides and clears the old page.
 addEventListener('click',event=>{
  if(event.defaultPrevented||event.metaKey||event.ctrlKey||event.shiftKey||event.altKey)return
  const link=event.target.closest?.('a[href]')
  if(link&&!link.download&&new URL(link.href,location.href).origin===location.origin)remember()
 })
 addEventListener('pagehide',()=>{loaded=false})
 addEventListener('pageshow',e=>{
  if(e.persisted)pending=history.state?.afterhours
 })
 // Page traversal can emit both popstate and hashchange for the same entry.
 addEventListener('popstate',event=>{
  handled=location.href
  pending=event.state?.afterhours
  if(loaded&&!restore())show()
 })
 addEventListener('hashchange',()=>{
  if(handled===location.href)return
  handled=location.href
  pending=null
  show()
 })
 return {
  remember,restore,
  visit(url,options){
   remember()
   history.pushState(null,'',url)
   handled=location.href
   pending=null
   show(null,options)
  }
 }
}
