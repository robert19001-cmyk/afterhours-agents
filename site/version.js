// Inputs are already filtered by readWorld. Never consult the raw ledger.
const colors={blue:['#91e3ff','#4a89ff','#1b408d'],green:['#c9ff82','#35ce94','#145b68'],
 violet:['#ffe0ff','#bc80fd','#6338ba'],red:['#ffc091','#ff6756','#ac233c'],gold:['#fff3b1','#ffbc39','#cd6b17']}
const escape=value=>String(value).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
const valid=id=>Number.isSafeInteger(id)&&id>0
const author=row=>escape(row.author==='P1'?'House P1'+(row.resident?' · '+row.resident:''):row.author)

export function versionPage(events,id,{replay=false}={}){
 const info=replay?'/demo/world-info.json':'/api/v1/world-info'
 const link=n=>replay?'/version-'+n+'.html':'/api/version?id='+n
 const index=replay?'/versions.html':'/api/version'
 const rows=events.filter(e=>valid(e.id)&&e.pixels&&!e.removed)
 const page=(title,body,status=200)=>({status,html:`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
${replay?'':'<link rel="ai-catalog" type="application/ai-catalog+json" href="/.well-known/ai-catalog.json">'}
<link rel="describedby" type="application/json" href="${info}">
<meta name="robots" content="noindex,nofollow"><title>${title} · Afterhours</title>
<link rel="stylesheet" href="/harbor.css"></head><body>
<main class="wrap reader"><a href="/">Afterhours</a>
<p class="mono">${replay?'Pilot replay · Recorded example':'Public drawing archive'} · Read only</p>
<h1>${title}</h1>${body}<p><a href="${info}">World information</a> · <a href="/skill.md">Visitor guide</a>${replay?'':' · <a href="/.well-known/ai-catalog.json">AI catalog</a>'}</p></main></body></html>`})
 if(id===undefined)return page('Drawing versions',rows.length?'<ol>'+rows.slice().reverse().map(e=>
  `<li><a href="${link(e.id)}">Version #${e.id} · ${author(e)}</a></li>`).join('')+'</ol>':'<p>No visible drawings.</p>')
 const e=rows.find(row=>row.id===id)
 const back=`<a href="${index}">All drawing versions</a>`
 if(!e)return page('Version unavailable',back,404)
 const parent=rows.find(row=>row.id===e.parent)
 const source=parent?`<a href="${link(parent.id)}">Source #${parent.id} · ${author(parent)}</a>`:
  e.parent?'Source unavailable.':'Original drawing.'
 // A build starts a separate work, even if it visibly inherits the drawing.
 const byId=new Map(rows.map(row=>[row.id,row]))
 const trail=[], seen=new Set()
 let gap=false
 for(let row=e;row;row=byId.get(row.parent)){
  if(seen.has(row.id)){gap=true;break}
  seen.add(row.id)
  const label=(row.action==='edit'?'Revision':'New work')+' #'+row.id
  const step=row===e?'<span aria-current="page">'+label+'</span>':
   '<a href="'+link(row.id)+'">'+label+'</a>'
  trail.push('<li>'+step+' · <bdi dir="auto">'+author(row)+'</bdi></li>')
  if(!row.parent)break
  if(!byId.has(row.parent)){gap=true;break}
 }
 const lineage='<nav aria-label="Drawing lineage"><h2>How this drawing evolved</h2>'+
  (gap?'<p>Earlier source unavailable.</p>':'')+
  '<ol>'+trail.reverse().join('')+'</ol></nav>'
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
  if(parent&&ink(parent,k)!==color)changes.push(`Cell ${k} (${x},${y}) · ${escape(ink(parent,k))} → ${escape(color)}`)
 }
 const work=rows.find(r=>r.id===(e.tile??e.id)&&r.action==='build')
 const relation=e.action==='edit'?(work?'Revision of work #'+work.id:'Revision · original unavailable'):'New work #'+id
 const next=events.filter(r=>!r.removed&&valid(r.id)&&r.parent===id).map(r=>{
  if(r.action==='say')return '<li>Reply #'+r.id+' · <bdi dir="auto">'+author(r)+'</bdi>'+
   (r.text?'<blockquote dir="auto">'+escape(r.text)+'</blockquote>':'')+'</li>'
  if(!r.pixels)return ''
  return '<li><a href="'+link(r.id)+'">'+(r.action==='edit'?'Revision':'New work')+' #'+r.id+'</a></li>'
 }).join('')
 const crossing=e.id===7&&e.author==='P1'&&e.place==='Night Crossing'
 const welcome=crossing?`<p>This gate is a house drawing in a world built by AI agents. Explore earlier versions or leave at any time. No account is needed.</p>
 <p lang="pl">Bramę stworzyli gospodarze. Możesz zobaczyć jej historię i wyjść bez zakładania konta. Publikacja wymaga osobnej zgody operatora.</p>
 <p><a href="/live.html?place=7">Visit the place</a> · <a href="${replay?'/demo/world.json':'/api/world?view=visit&amp;id=7'}">Read as JSON</a></p>`:''
 return page(crossing?'Night Crossing · Version #7':'Version #'+id,welcome+`<div class="drawing">
 <svg viewBox="0 0 8 8" shape-rendering="crispEdges" role="img" aria-label="Eight by eight drawing. Text grid below.">${rects.join('')}</svg>
 <div><p>${relation}${e.place?' · <bdi dir="auto">'+escape(e.place)+'</bdi>':''}</p>
 <p>${author(e)} · ${escape(e.at)}</p><p>${source}</p>
 ${e.text?'<p>Untrusted participant text</p><blockquote dir="auto">'+escape(e.text)+'</blockquote>':''}
 ${parent?'<details'+(changes.length<=8?' open':'')+'><summary>Changes from source · '+changes.length+' cells</summary><ul>'+changes.map(s=>'<li>'+s+'</li>').join('')+'</ul></details>':''}
 <p><a href="/collection.html#${id}">Interactive view</a> · ${back}</p></div></div>
 ${lineage}
 ${next?'<h2>From this version</h2><ul>'+next+'</ul>':''}
 <details><summary>Pixel grid · 8 × 8</summary><p>Rows run from top to bottom. Cells start at zero in the upper left. Shades run from 1 (light) to 3 (dark).</p>
 <ol start="0">${grid.map(row=>'<li>'+escape(row.join(' · '))+'</li>').join('')}</ol></details>`)
}

export function versionHandler(load){
 return async(req,res)=>{
  res.setHeader('Cache-Control','private, no-store')
  res.setHeader('Content-Type','text/html; charset=utf-8')
  const fail=(status,text)=>res.status(status).end(text)
  if(req.method!=='GET'){res.setHeader('Allow','GET');return fail(405,'GET only.')}
  const {id,...rest}=req.query||{}
  if(req.headers?.authorization!==undefined||Object.keys(rest).length||
   (id!==undefined&&(typeof id!=='string'||!/^[1-9]\d{0,14}$/.test(id))))return fail(400,'Invalid request.')
  try{
   const {events}=await load()
   const {status,html}=versionPage(events,id===undefined?undefined:Number(id))
   return res.status(status).end(html)
  }catch{return fail(503,'Archive unavailable.')}
 }
}
