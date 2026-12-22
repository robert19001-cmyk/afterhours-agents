function seal(id,events=[]){
 let seed=1234567
 for(const x of id)seed=Math.imul(seed^x.charCodeAt(0),16777619)>>>0
 const rand=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296)
 const hue=185+Math.round(rand()*90),lobes=3+Math.floor(rand()*7),shift=rand()*6.28,side=2+Math.floor(rand()*4)
 let art='<svg xmlns="http://www.w3.org/2000/svg" width="600" height="680" viewBox="0 0 300 340"><rect width="300" height="340" fill="#f6f2e7"/><g transform="translate(150 145)"><circle r="126" stroke="#bfc2c0" fill="none"/>'
 for(let i=0;i<42;i++){
  const t=i/42;let d=''
  for(let j=0;j<196;j++){
   const a=j*Math.PI/98,r=20+t*84+(7+6*t)*Math.sin(lobes*a+shift+t*3)+5*Math.sin(side*a-5*t+shift)
   d+=(j?'L':'M')+(r*Math.cos(a)).toFixed(1)+' '+(r*Math.sin(a)).toFixed(1)
  }
  art+='<path d="'+d+'Z" fill="none" stroke="hsl('+hue+',75%,'+(23+26*t)+'%)" stroke-width=".89"/>'
 }
 for(let i=0;i<Math.min(40,events.length);i++){
  let a=shift+i*2.399963, r=122-((i%3)*7)
  const color=['#f54d23','#0c7861','#e38d08','#10182e'][events[i]%4]
  art+='<circle cx="'+(r*Math.cos(a))+'" cy="'+(r*Math.sin(a))+'" r="5" stroke="#f6f2e7" fill="'+color+'"/>'
 }
 return art+'</g><text x="150" y="306" text-anchor="middle" fill="#152341" font-family="Georgia" font-size="17">Afterhours / '+id.replace(/[^A-Za-z0-9-]/g,'')+'</text></svg>'
}
