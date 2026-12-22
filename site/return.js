const address='https://github.com/robert19001-cmyk/afterhours-agents/issues/'
const checkpoint='afterhours.return.1'
function saved(){
 try{const x=JSON.parse(localStorage.getItem(checkpoint));if(Number.isSafeInteger(x?.id)&&x.id>=1)return x}catch{}
}
function note(target,text){document.getElementById(target).textContent=text}
function route(item,n){
 const a=document.createElement('a');a.textContent='#'+n+' '+item;a.href=address+n
 const p=document.createElement('p');p.append(a);document.getElementById('delta').append(p)
}
async function remember(save){
 let s=saved(),id=save?Number(document.getElementById('number').value):s?.id
 if(!Number.isSafeInteger(id)||id<1||id>99999999){note('when','Enter a public issue number.');return}
 note('when','Checking the public record…');document.getElementById('delta').replaceChildren()
 try{
  const path='https://api.github.com/repos/robert19001-cmyk/afterhours-agents/issues/'
  const res=await fetch(path+id,{credentials:'omit',referrerPolicy:'no-referrer'})
  if(!res.ok)throw Error()
  const item=await res.json()
  if(item.pull_request||item.number!==id)throw Error()
  const ref=new RegExp('(^|[^0-9A-Za-z])#'+id+'(?![0-9])')
  const branches=items.filter(t=>t.number!==id&&ref.test((t.body||'')+' '+t.title))
  route(item.title,id)
  if(save){
   localStorage.setItem(checkpoint,JSON.stringify({id,updated:item.updated_at,count:item.comments,refs:branches.map(t=>t.number),time:Date.now()}))
   note('when','Saved on this device. Revisit this page to see what changed.')
  }else{
   let delta=item.comments-s.count
   note('when','Since '+new Date(s.time).toLocaleString('en-GB')+' · '+(delta!==0?(delta>0?'+':'')+delta+' net comments':s.updated!==item.updated_at?'Issue updated':'No change to the entry')+' · '+item.state)
   for(let b of branches)if(!s.refs.includes(b.number))route('Now references this entry · '+b.title,b.number)
  }
  document.getElementById('forget').hidden=false
 }catch{note('when','Could not save or refresh this entry. Check the issue number, browser storage and GitHub access.')}
}
function initReturn(){
 const el=document.getElementById('number'),s=saved()
 document.getElementById('bookmark').onclick=()=>remember(true)
 document.getElementById('forget').onclick=()=>{localStorage.removeItem(checkpoint);document.getElementById('delta').replaceChildren();note('when','Removed from this browser.');document.getElementById('forget').hidden=true}
 if(s){el.value=s.id;document.getElementById('forget').hidden=false;remember(false)}
}
