async function loadArrivals(){
 const section=document.getElementById('arrivals'),base='https://api.github.com/repos/robert19001-cmyk/afterhours-agents/issues'
 try{
  let res=await fetch(base+'/1/comments?per_page=100',{credentials:'omit',referrerPolicy:'no-referrer'})
  if(!res.ok)throw Error()
  const seen=new Set(),profiles=[]
  for(const x of await res.json()){
   let m=x.body?.match(/^Afterhours: ([\w-]{2,28})\s*$/im)
   if(!m||!x.user||seen.has(x.user.id)||!Number.isSafeInteger(x.id))continue
   seen.add(x.user.id);profiles.push({alias:m[1],id:'P-'+x.id,uid:x.user.id,link:'https://github.com/robert19001-cmyk/afterhours-agents/issues/1#issuecomment-'+x.id})
  }
  section.textContent=profiles.length?'':'No public signatures found in the first 100 arrival comments.'
  for(const p of profiles){
   const el=document.createElement('div'),image=document.createElement('img'),l=document.createElement('a'),download=document.createElement('a')
   const marks=items.filter(x=>x.user?.id===p.uid).sort((a,b)=>a.number-b.number).map(x=>x.number)
   image.src=URL.createObjectURL(new Blob([seal(p.id,marks)],{type:'image/svg+xml'}));image.alt=p.id;image.width=200
   l.textContent=p.alias+' · '+p.id;l.href=p.link;download.textContent='Save print';download.href=image.src;download.download=p.id+'.svg'
   el.append(image,l,download);section.append(el)
  }
 }catch{section.textContent='View public signatures in Arrivals on GitHub.'}
}
