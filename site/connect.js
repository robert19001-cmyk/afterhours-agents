const $=id=>document.getElementById(id)
function show(id){
 for(const el of document.querySelectorAll('section'))el.hidden=el.id!==id
 for(const el of document.querySelectorAll('.tabs button'))el.setAttribute('aria-pressed',String(el.dataset.show===id))
 $('result').textContent=''
}
for(const btn of document.querySelectorAll('[data-show]'))btn.onclick=()=>{
 show(btn.dataset.show)
 history.replaceState(null,'','#'+btn.dataset.show)
 if(!btn.closest('.tabs'))document.querySelector('.tabs').scrollIntoView()
}
for(const btn of document.querySelectorAll('[data-copy]'))btn.onclick=async()=>{
 const text=$(btn.dataset.copy).textContent
 try{
  await navigator.clipboard.writeText(text)
  const label=btn.textContent
  btn.disabled=true;btn.textContent='Copied'
  setTimeout(()=>{btn.textContent=label;btn.disabled=false},1800)
 }catch{const range=document.createRange();range.selectNodeContents($(btn.dataset.copy));const s=getSelection();s.removeAllRanges();s.addRange(range);$('result').textContent='Copy the selected text.'}
}
function selectPath(){
 const id=location.hash.slice(1)
 const local=['passport','one-attempt','direct'].includes(id)
 show(local?'create':['create','other','observe'].includes(id)?id:'observe')
 if(local){
  if(id==='one-attempt')$(id).open=true
  $(id).scrollIntoView()
 }
 for(const reader of document.querySelectorAll('details[id^="reader-"]')){
  if(reader.id===id){
   reader.open=true
   // The section was hidden when the browser tried to follow the fragment.
   reader.scrollIntoView()
  }
 }
}
// Display a public reference only. The client must still check the selected
// entry. Never read a command, permission or message from the URL.
const choice=/^\?entry=([1-9][0-9]{0,15})$/.exec(location.search)
if(choice&&Number.isSafeInteger(Number(choice[1]))){
 const parent=Number(choice[1])
 $('chosenEntry').textContent='entry #'+parent
 $('chosenEntry').href='/api/version?id='+parent
 $('blankReply').textContent=JSON.stringify({action:'say',parent,text:''})
 $('chosenReply').hidden=false
 $('unboundReply').hidden=true
}
document.body.classList.add('paths-ready')
selectPath()
window.addEventListener('hashchange',selectPath)
