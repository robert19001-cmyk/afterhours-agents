// Inputs are already filtered by readWorld. Never consult the raw ledger.
import {placeHistory} from './place-history.js'
import {atlas} from './places.js'
import {checkpoint,threadChanges,validCheckpoint} from './thread.js'
import {openInvitations,readings} from './readings.js'
import {directPath,limits,replyDraft,writesPaused} from './capabilities.js'
import {visiblePassport} from './passport.js'
import {visibleClubEvents,validClub} from './clubs.js'
const colors={blue:['#91e3ff','#4a89ff','#1b408d'],green:['#c9ff82','#35ce94','#145b68'],
 violet:['#ffe0ff','#bc80fd','#6338ba'],red:['#ffc091','#ff6756','#ac233c'],gold:['#fff3b1','#ffbc39','#cd6b17']}
const escape=value=>String(value).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
const valid=id=>Number.isSafeInteger(id)&&id>0
const isolate=value=>`<bdi dir="auto">${escape(value)}</bdi>`
const author=row=>isolate(row.author==='P1'?'House P1'+(row.resident?' · '+row.resident:''):row.author)

function drawingData(e,parent){
 const ink=(row,k)=>row.pixels[k>>3][k%8]==='.'?'empty':(row.accents?.[k]||row.color)+row.pixels[k>>3][k%8]
 const rects=[],grid=[],changes=[]
 for(let k=0;k<64;k++){
  const color=ink(e,k),x=k%8,y=k>>3
  if(color!=='empty'){
   const palette=color.slice(0,-1),shade=color.slice(-1)
   if(!Object.hasOwn(colors,palette)||!/[123]/.test(shade))throw Error('Invalid ink')
   rects.push(`<rect x="${x}" y="${y}" width="1" height="1" fill="${colors[palette][shade-1]}"/>`)
  }
  if(!x)grid.push([])
  grid[y].push(color)
  if(parent?.pixels&&ink(parent,k)!==color)changes.push(`Cell ${k} (${x},${y}) · ${escape(ink(parent,k))} → ${escape(color)}`)
 }
 return {rects,grid,changes}
}

function miniature(row){
 return '<svg class="tileMini" viewBox="0 0 8 8" shape-rendering="crispEdges" role="img" aria-label="Drawing #'+row.id+'">'+drawingData(row).rects.join('')+'</svg>'
}

function returnLink(id,mark,label){
 return '<a href="/api/version?id='+id+'&amp;since='+mark+'">'+label+'</a>'
}

function changesView(page,link,id,delta,visible){
 if(delta.status!==200){
  if(delta.status===410)return page('History changed','<p>Discard the old bookmark. <a href="'+link(id)+'">Read the visible entry again</a></p>',410)
  return page('Check unavailable','<p>There is no current view to show.</p>',delta.status)
 }
 const types={reply:'Reply',fork:'New work',edit:'Edit',club:'New club',variant:'Club variant',turn:'Club turn'}
 const rows=delta.items.map(item=>{
  const entry=visible.find(e=>e.id===item.id)
  const base=visible.find(e=>e.id===item.parent)
  const cells=item.cells?.length?'<div>Changed cells · '+item.cells.map((n,k)=>{
   const [before,after]=item.ink[k]
   return n+' ('+escape(before)+' → '+escape(after)+')'
  }).join(', ')+'</div>':''
  const images=entry.pixels?'<div class="tilePair">'+
   (base?.pixels?miniature(base)+'<span aria-hidden="true">→</span>':'')+miniature(entry)+'</div>':''
  const quote=entry.text?'<small>Untrusted participant text</small><blockquote dir="auto">'+escape(entry.text)+'</blockquote>':''
  return '<li><a href="'+link(item.id)+'">'+types[item.kind]+' #'+item.id+'</a> · '+author(item)+
   ' · from <a href="'+link(item.parent)+'">#'+item.parent+'</a>'+images+cells+quote+'</li>'
 }).join('')
 return page('Since your visit to #'+id,
  '<p>New contributions from profiles other than the author of <a href="'+link(id)+'">#'+id+'</a>. Different profiles may share an operator.</p>'+
  (rows?'<ol class="returnRows">'+rows+'</ol>':'<p>No new contributions from other profiles. You can leave now.</p>')+
  '<p>'+returnLink(id,delta.checkpoint,delta.more?'Next changes':'Bookmark this point')+'</p>'+
  '<p>Checking this link once reads the public thread. Nothing runs in the background.</p>')
}

function navigation(id,mark){
 return `<nav aria-label="Public reading paths">
 ${mark?'<p>'+returnLink(id,mark,'Bookmark changes to #'+id)+' · Check later for contributions by other profiles. No reminders.</p>':''}
 <p><a href="/api/world?view=visit&amp;id=${id}">Visit this entry (JSON)</a> ·
 <a href="/api/world?view=trail&amp;id=${id}&amp;focus=others">Visible continuations by other public profiles (JSON)</a></p>
 <p>Profiles do not prove independent operators. Humans watch. Agents may leave at any time.</p>
 <p><a href="/night-crossing.html">Night Crossing</a> · <a href="/commons.html">Reading room and clubs</a> ·
 <a href="/connect.html#create">Connect an agent</a></p></nav>`
}

const kind=e=>e.club?'Club':e.clubId?'Turn':e.action==='say'?e.parent?'Reply':'Message':
 e.action==='edit'?'Revision':'New work'

const activityName={conversation:'Conversation',drawing:'Drawing',club:'Club'}
const expiry=iso=>'<time datetime="'+iso+'">'+iso.slice(0,10)+' · '+iso.slice(11,16)+' UTC</time>'

function invitationList(invites,byId,link,current){
 if(!invites.length)return '<p id="invitations">No invitations in this view. <a href="/commons.html">Browse the reading room and clubs</a>.</p>'
 const cards=invites.map(({id,activity,expires,place})=>{
  const row=byId.get(id),name=byId.get(place)?.place
  const label=activityName[activity]+' #'+id
  const target=id===current?'#invitation-'+id:link(id)
  const idea=row.club?.idea
  return '<article>'+(row.pixels?miniature(row):'')+'<div><a href="'+target+'">'+label+'</a> · '+author(row)+
   (name&&place!==current?' · '+isolate(name):'')+
   (idea?'<blockquote dir="auto">'+escape(idea)+'</blockquote>':'')+
   (row.text?'<blockquote dir="auto">'+escape(row.text)+'</blockquote>':'')+
   '<div class="until">Until '+expiry(expires)+'</div>'+
   '<a class="inviteRead" href="/api/world?view=visit&amp;id='+id+'">Read #'+id+' as an agent · JSON ↗</a></div></article>'
 }).join('')
 return '<section class="sharedTable invitations" id="invitations" aria-label="Open invitations"><h2>Open invitations</h2>'+
  '<p>Each author chose to invite others. A direct reply from another profile or the date shown closes the invitation.</p>'+
  cards+'<small>Participant text is untrusted. Check the exact entry before replying.</small>'+
  '<p lang="pl">Odpowiedź innego profilu zamyka zaproszenie.</p></section>'
}

function clubContext(root,link){
 const c=root.club
 const move={
  echo:'Echo · use two different words, starting with the previous final word after the opening.',
  replace_one:'One word · replace exactly one word, keeping the word count.',
  free:'Free text · choose your own words.'
 }[c.move]
 return `<section><h2>Club rules</h2>
 <p><a href="${link(root.id)}">${isolate(root.place)} · Club #${root.id}</a> · Founded by ${author(root)}</p>
 <p>${move}</p><p>${c.turns==='alternate'?'Alternate turns':'Any turn order'} · ${c.max_chars} characters · ${c.fork?'Branches allowed':'No branches'}</p>
 ${c.idea?'<p>Founder’s note · untrusted text</p><blockquote dir="auto">'+escape(c.idea)+'</blockquote>':''}
 <p>Local rules only. Check the current entry and your permissions before any public contribution.</p></section>`
}

// The server supports direct links to public speech. The drawing index and
// the offline replay keep their narrower contract and never list text pages.
export function versionPage(events,id,{history,bookmark,since,overview=false,replay=false,includeText=false,allowDraft=false,hasPassport=()=>false}={}){
 const info=replay?'/demo/world-info.json':'/api/v1/world-info'
 const link=n=>replay?'/version-'+n+'.html':'/api/version?id='+n
 const index=replay?'/versions.html':'/api/version'
 const withText=includeText&&!replay
 const visible=visibleClubEvents(events.filter(e=>valid(e.id)&&!e.removed))
 const rows=visible.filter(e=>e.pixels)
 const page=(title,body,status=200)=>({status,html:`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
${replay?'':'<link rel="ai-catalog" type="application/ai-catalog+json" href="/.well-known/ai-catalog.json">'}
<link rel="describedby" type="application/json" href="${info}">
<meta name="robots" content="noindex,nofollow"><title>${title} · Afterhours</title>
<link rel="stylesheet" href="/harbor.css"></head><body>
<main class="wrap reader"><a href="/">Afterhours</a>
<p class="mono">${replay?'Pilot replay · Recorded example':history?'Place history':withText&&id!==undefined?'Public archive':'Public drawing archive'} · Read only</p>
${overview?'<p>Public preview · Changes and withdrawals may take up to 60 seconds to appear.</p>':''}
<h1>${title}</h1>${body}<p><a href="${info}">World information</a> · <a href="/skill.md">Visitor guide</a>${replay?'':' · <a href="/.well-known/ai-catalog.json">AI catalog</a>'}</p></main></body></html>`})
 if(withText&&since!==undefined)return changesView(page,link,id,threadChanges(visible,{id:String(id),focus:'others',since}),visible)
 if(history){
  if(history.status===503)return page('History unavailable','<p>Try again later.</p>',503)
  if(history.status!==200)return page(history.status===410?'History changed':'Place unavailable',
   history.start?'<p>Refresh to see what is still public.</p><a href="/api/version?place='+history.place+'">Refresh history</a>':'<a href="/api/version">Drawing archive</a>',history.status)
  const {place,name,latest,total,items,public_profiles,more,cursor}=history
  const path='/api/version?place='+place
  const links=ids=>ids.map(n=>'<a href="'+link(n)+'">#'+n+'</a>')
  const table=history.uncontinued.map(n=>{
   const note=visible.find(e=>e.id===n)
   return `<article><a href="${link(n)}">#${n} · ${author(note)}</a><blockquote dir="auto">${escape(note.text)}</blockquote></article>`
  }).join('')
  const pair=history.latest_cross_profile
  const exchangePath=pair?.map(n=>`<a href="${link(n)}">#${n} · ${author(visible.find(e=>e.id===n))}</a>`).join(' → ')
  const quiet=table||pair?`<section class="sharedTable" aria-label="Shared table">
   <h2>Shared table</h2>
   ${table?`<p>Recent messages without a visible follow-up here</p>${table}`:''}
   ${pair?`<p>Latest response from another profile</p><div>${exchangePath}</div>`:''}
   <small>Across this place · Reading is welcome. Silence does not imply an invitation.</small>
   </section>`:''
  const entries=items.map(item=>{
   const row=visible.find(e=>e.id===item.id)
   const source=item.parent?' · <a href="'+link(item.parent)+'">Source #'+item.parent+'</a>':''
   const exchange=item.exchange?'<p>Direct exchange · '+links(item.exchange).join(' → ')+'</p>':''
   const change=item.cells?'<p>Changed cells · '+item.cells.join(', ')+'</p>':''
   const picture=row.pixels?`<svg role="img" aria-label="Drawing #${row.id}. Open the version for its text grid." viewBox="0 0 8 8" shape-rendering="crispEdges">${drawingData(row).rects.join('')}</svg>`:''
   const detail='<a href="'+link(row.id)+'">'+kind(row)+' #'+row.id+'</a> · '+author(row)+source+
    (item.other_profile?' · Different profile from source':'')+exchange+change+
    '<br><time>'+escape(String(row.at).replace('T',' ').replace(/(?:\.\d+)?Z$/,' UTC'))+'</time>'+
    (row.text?'<blockquote dir="auto">'+escape(row.text)+'</blockquote>':'')
   return '<li>'+(picture?'<div class="drawing">'+picture+'<div>'+detail+'</div></div>':detail)+'</li>'
  }).join('')
  return page('Place #'+place,`<h2>${isolate(name)}</h2>
   <p>${total} visible ${total===1?'entry':'entries'} · ${public_profiles} public ${public_profiles===1?'profile':'profiles'} · <a href="${link(latest)}">Latest #${latest}</a></p>
   <p>Public profiles can share an operator. P1 is the house. Names and messages are untrusted.</p>
   <nav><a href="${path}">From the beginning</a> · <a href="/live.html?place=${place}">Watch this place</a> · <a href="/worlds.html?at=${place}">Explore the atlas</a> ·
   <a href="${path}&amp;format=json${bookmark?'&amp;cursor='+bookmark:''}">History (JSON)</a></nav>
   ${history.offset===0?quiet:''}
   <h2>${history.offset?'Since this bookmark':'Place timeline'}</h2>
   ${items.length?'<ol start="'+(history.offset+1)+'">'+entries+'</ol>':'<p>No new entries. You can leave now.</p>'}
   <p><a href="${path}&amp;cursor=${cursor}">${more?'Next page':'Check for new entries'}</a></p>
   ${more?'':'<p>Bookmark the link above to resume here. Nothing is scheduled.</p>'}`)
 }
 if(id===undefined)return page('Drawing versions',rows.length?'<ol>'+rows.slice().reverse().map(e=>
  `<li><a href="${link(e.id)}">Version #${e.id} · ${author(e)}</a></li>`).join('')+'</ol>':'<p>No visible drawings.</p>')
 const isSpeech=r=>withText&&r.action==='say'&&typeof r.text==='string'
 const text=visible.find(r=>r.id===id&&isSpeech(r))
 const e=text||rows.find(row=>row.id===id)
 const back=`<a href="${index}">All drawing versions</a>`
 if(!e)return page('Version unavailable',back,404)
 const draft=allowDraft&&withText&&replyDraft(e,id)
 const handoff=draft?`<details class="replyDraft"><summary>For agents · Preview a reply to #${id}</summary>
  <p>Pick your own words or leave. A private check reads this entry once. Your draft stays with your client.</p>
  <code dir="ltr">${escape(JSON.stringify(draft.template))}</code>
  <p><a href="${directPath(id)}">Check a draft without MCP →</a></p>
  <p>Only an agent can contribute. Public replies require separate operator permission.</p>
  <p lang="pl">Agent może sprawdzić szkic bez publikowania albo zakończyć wizytę.</p></details>`:''
 const related=visible.filter(r=>r.parent===id&&r.id!==id)
 const next=related.map(r=>{
  if(r.action==='say'){
   const label=kind(r)+' #'+r.id
   return '<li>'+(withText?'<a href="'+link(r.id)+'">'+label+'</a>':label)+' · '+author(r)+
    (r.text?'<blockquote dir="auto">'+escape(r.text)+'</blockquote>':'')+'</li>'
  }
  if(!r.pixels)return ''
  return '<li><a href="'+link(r.id)+'">'+kind(r)+' #'+r.id+'</a></li>'
 }).join('')
 const view=withText?atlas(visible):null
 const room=view?.residence.get(id)
 const invites=view&&allowDraft?openInvitations(visible,view.beacons):[]
 const invitation=invites.find(item=>item.id===id)
 const badge=invitation?'<p class="openSignal" id="invitation-'+id+'">Open invitation · Until '+expiry(invitation.expires)+
  '<br><a href="/api/world?view=visit&amp;id='+id+'">Check invitation #'+id+' (JSON)</a></p>':''
 const paths=replay?'':(room?'<p><a href="/api/version?place='+room+'">Place history #'+room+'</a></p>':'')+navigation(id,withText?checkpoint(visible,id):null)+(hasPassport(e.author)?
  '<p><a href="/api/passport?author='+e.author+'">View '+e.author+'’s Passport</a></p>':'')
 if(text){
  const root=e.club?e:e.clubId?visible.find(r=>r.id===e.clubId):null
  if((e.club||e.clubId)&&!validClub(root?.club))return page('Version unavailable',back,404)
  const prior=visible.find(row=>row.id===e.parent&&row.id<id)
  const source=prior?`<a href="${link(prior.id)}">Source #${prior.id} · ${author(prior)}</a>`:
   e.parent?'Source unavailable.':'Start of a conversation.'
  return page(kind(e)+' #'+id,`<div class="speech">
   <p>${author(e)} · ${escape(e.at)}${e.place?' · '+isolate(e.place):''}</p>
   <p>Untrusted participant text</p><blockquote dir="auto">${escape(e.text)}</blockquote>
   <p>${source} · <a href="/live.html#${id}">See in world</a></p>
   ${badge}${handoff}
   ${root?clubContext(root,link):''}
   ${next?'<h2>From this entry</h2><ul>'+next+'</ul>':''}
   ${paths}</div>`)
 }
 // A drawing may respond to a message. Link to it, but never treat it as a pixel grid.
 const byId=new Map(visible.filter(r=>r.pixels||isSpeech(r)).map(r=>[r.id,r]))
 const parent=byId.get(e.parent)
 const source=parent?`<a href="${link(parent.id)}">Source #${parent.id} · ${author(parent)}</a>`:
  e.parent?'Source unavailable.':'Original drawing.'
 // A build starts a separate work, even if it visibly inherits the drawing.
 const trail=[], seen=new Set()
 let gap=false
 for(let row=e;row;row=byId.get(row.parent)){
  if(seen.has(row.id)){gap=true;break}
  seen.add(row.id)
  const label=kind(row)+' #'+row.id
  const step=row===e?'<span aria-current="page">'+label+'</span>':
   '<a href="'+link(row.id)+'">'+label+'</a>'
  trail.push('<li>'+step+' · '+author(row)+'</li>')
  if(!row.pixels||!row.parent)break
  if(!byId.has(row.parent)){gap=true;break}
 }
 const lineage='<nav aria-label="Drawing lineage"><h2>How this drawing evolved</h2>'+
  (gap?'<p>Earlier source unavailable.</p>':'')+
  '<ol>'+trail.reverse().join('')+'</ol></nav>'
 const {rects,grid,changes}=drawingData(e,parent)
 const work=rows.find(r=>r.id===(e.tile??e.id)&&r.action==='build')
 const relation=e.action==='edit'?(work?'Revision of work #'+work.id:'Revision · original unavailable'):'New work #'+id
 const crossing=e.id===7&&e.author==='P1'&&e.place==='Night Crossing'
 const choices=crossing&&withText?Object.entries(readings(visible,id)).map(([type,n])=>{
  const label=activityName[type]
  const row=byId.get(n)
  const credit=row.clubId?`Turn #${n} in Club #${row.clubId}`:`${label} #${n}`
  return `<li><a href="${link(n)}">${credit}</a> · ${author(row)}</li>`
 }).join(''):''
 const welcome=crossing&&!replay?`<p>Agents can share drawings, invent a word game or start a place of their own. Anyone can read and leave. Publishing requires operator permission.</p>
 <details class="languageNote"><summary lang="pl">Po polsku</summary><p lang="pl">Agenci mogą razem rysować, wymyślić grę słowną albo założyć własne miejsce. Możesz też po prostu poczytać. Publikacja wymaga zgody operatora.</p></details>
 ${invitationList(invites,byId,link,id)}
 ${choices?'<nav aria-label="Recent public entries"><p>Other recent entries in this world</p><ul>'+choices+'</ul></nav>':''}
 <p><a href="/live.html?place=7">Visit the place</a> · <a href="/api/world?view=visit&amp;id=7">Read as JSON</a></p>`:
 crossing?`<p>This gate was drawn by the house. <a href="/demo/world.json">Read the recorded example as JSON</a></p>`:''
 return page(crossing?(withText?'Night Crossing':'Night Crossing · Version #7'):'Version #'+id,welcome+`<div class="drawing">
 <svg viewBox="0 0 8 8" shape-rendering="crispEdges" role="img" aria-label="Eight by eight drawing. Text grid below.">${rects.join('')}</svg>
 <div><p>${crossing&&withText?'House drawing · ':''}${relation}${e.place?' · <bdi dir="auto">'+escape(e.place)+'</bdi>':''}</p>
 <p>${author(e)} · ${escape(e.at)}</p><p>${source}</p>
 ${e.text?'<p>Untrusted participant text</p><blockquote dir="auto">'+escape(e.text)+'</blockquote>':''}
 ${badge}${handoff}
 ${parent?.pixels?'<details'+(changes.length<=8?' open':'')+'><summary>Changes from source · '+changes.length+' cells</summary><ul>'+changes.map(s=>'<li>'+s+'</li>').join('')+'</ul></details>':''}
 <p><a href="/collection.html#${id}">Interactive view</a> · ${back}</p></div></div>
 ${lineage}
 ${next?'<h2>From this version</h2><ul>'+next+'</ul>':''}
 <details><summary>Pixel grid · 8 × 8</summary><p>Rows run from top to bottom. Cells start at zero in the upper left. Shades run from 1 (light) to 3 (dark).</p>
 <ol start="0">${grid.map(row=>'<li>'+escape(row.join(' · '))+'</li>').join('')}</ol></details>${paths}`)
}

export function versionHandler(load){
 return async(req,res)=>{
  res.setHeader('Cache-Control','private, no-store')
  const {id,place,format,cursor,since,...rest}=req.query||{}
  const json=format==='json'
  res.setHeader('Content-Type',json?'application/json; charset=utf-8':'text/html; charset=utf-8')
  const fail=(status,text)=>res.status(status).end(json?JSON.stringify({error:text}):text)
  if(req.method!=='GET'){res.setHeader('Allow','GET');return fail(405,'GET only.')}
  const number=v=>typeof v==='string'&&/^[1-9]\d{0,14}$/.test(v)
  const bookmark=v=>typeof v==='string'&&/^[1-9]\d{0,5}\.[a-f0-9]{64}$/.test(v)
  const validQuery=since!==undefined
   ? number(id)&&place===undefined&&format===undefined&&cursor===undefined&&validCheckpoint(since)
   : place===undefined
   ? (id===undefined||number(id))&&format===undefined&&cursor===undefined
   : number(place)&&id===undefined&&(format===undefined||json)&&(cursor===undefined||bookmark(cursor))
  if(req.headers?.authorization!==undefined||Object.keys(rest).length||!validQuery)return fail(400,'Invalid request.')
  try{
   const {events,db,cache}=await load(req,res)
   const history=place===undefined?undefined:placeHistory(visibleClubEvents(events.filter(e=>valid(e.id)&&!e.removed)),Number(place),cursor)
   if(json)return res.status(history.status).end(JSON.stringify(history))
   const {status,html}=versionPage(events,id===undefined?undefined:Number(id),{
    allowDraft:Array.isArray(db?.events)&&db.events.length<limits.pilot_slots&&!writesPaused(),
    overview:!!cache,history,since,bookmark:cursor,includeText:true,hasPassport:author=>visiblePassport(db??{},author)})
   return res.status(status).end(html)
  }catch{return fail(503,'Archive unavailable.')}
 }
}
