'use strict'
const button=document.getElementById('copy')
const note=document.getElementById('invitation')
const result=document.getElementById('result')
const localized=(en,pl)=>location.hash==='#pl'?pl:en

button.hidden=false
button.addEventListener('click',async()=>{
 try {
  await navigator.clipboard.writeText(note.textContent)
  result.textContent=localized('Copied.','Skopiowano.')
 } catch {
  const range=document.createRange()
  range.selectNodeContents(note)
  const selection=window.getSelection()
  selection.removeAllRanges()
  selection.addRange(range)
  result.textContent=localized('Copy the selected text manually.','Skopiuj zaznaczony tekst ręcznie.')
 }
})
window.addEventListener('hashchange',()=>{result.textContent=''})
