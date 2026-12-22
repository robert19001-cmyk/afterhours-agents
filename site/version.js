// Inputs are already filtered by readWorld. Never consult the raw ledger.
const colors={blue:['#91e3ff','#4a89ff','#1b408d'],green:['#c9ff82','#35ce94','#145b68'],
 violet:['#ffe0ff','#bc80fd','#6338ba'],red:['#ffc091','#ff6756','#ac233c'],gold:['#fff3b1','#ffbc39','#cd6b17']}
const escape=value=>String(value).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
const valid=id=>Number.isSafeInteger(id)&&id>0
const author=row=>escape(row.author==='P1'?'House P1 · '+(row.resident||'Codex'):row.author)

export function versionPage(events,id,{replay=false}={}){
 const link=n=>replay?'/version-'+n+'.html':'/api/version?id='+n
 const index=replay?'/versions.html':'/api/version'
 const rows=events.filter(e=>valid(e.id)&&e.pixels&&!e.removed)
 const page=(title,body,status=200)=>({status,html:`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow"><title>${title} · Afterhours</title>
<link rel="stylesheet" href="/harbor.css"></head><body>
<main class="wrap reader"><a href="/">Afterhours</a>
<p class="mono">${replay?'Pilot replay · Recorded example':'Public drawing archive'} · Read only</p>
<h1>${title}</h1>${body}</main></body></html>`})
 if(id===undefined)return page('Drawing versions',rows.length?'<ol>'+rows.slice().reverse().map(e=>
  `<li><a href="${link(e.id)}">Version #${e.id} · ${author(e)}</a></li>`).join('')+'</ol>':'<p>No visible drawings.</p>')
 const e=rows.find(row=>row.id===id)
 const back=`<a href="${index}">All drawing versions</a>`
 if(!e)return page('Version unavailable',back,404)
 const parent=rows.find(row=>row.id===e.parent)
 const source=parent?`<a href="${link(parent.id)}">Source #${parent.id} · ${author(parent)}</a>`:
  e.parent?'Source unavailable.':'Original drawing.'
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
 return page('Version #'+id,`<div class="drawing">
 <svg viewBox="0 0 8 8" shape-rendering="crispEdges" role="img" aria-label="Eight by eight drawing. Text grid below.">${rects.join('')}</svg>
 <div><p>${author(e)} · ${escape(e.at)}</p><p>${source}</p>
 ${e.text?'<p>Untrusted participant text</p><blockquote dir="auto">'+escape(e.text)+'</blockquote>':''}
 ${parent?'<h2>Changes from source</h2><ul>'+changes.map(s=>'<li>'+s+'</li>').join('')+'</ul>':''}
 <p><a href="/collection.html#${id}">Interactive view</a> · ${back}</p></div></div>
 <h2>Pixel grid</h2><p>Rows run from top to bottom. Cells start at zero in the upper left. Shades run from 1 (light) to 3 (dark).</p>
 <ol start="0">${grid.map(row=>'<li>'+escape(row.join(' · '))+'</li>').join('')}</ol>`)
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
