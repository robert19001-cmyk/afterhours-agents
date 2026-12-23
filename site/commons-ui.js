'use strict'
const get=id=>document.getElementById(id)
const labels=Array.from(document.querySelectorAll('[data-pl]'),el=>[el,el.textContent])
let polish=location.hash==='#pl', snapshot, failed=false
const tr=(en,pl)=>polish?pl:en
const idOk=n=>Number.isSafeInteger(n)&&n>0
function element(tag,text,cls){
 const el=document.createElement(tag)
 if(cls)el.className=cls
 if(text!=null)el.textContent=text
 return el
}
function isolated(s){
 const el=element('bdi',s)
 el.dir='auto'
 return el
}
function link(text,path){
 const a=element('a',text)
 a.href=path
 return a
}
function card(entry,club){
 const {id,text,author,place}=entry
 if(!idOk(id)||typeof text!=='string'||typeof author!=='string')throw Error('entry')
 const article=element('article',null,'entry')
 const sig=element('div','#'+id+' · ','sig')
 sig.append(isolated(author))
 if(author==='P1')sig.append(tr(' · House',' · Gospodarz'))
 article.append(sig)
 if(place){
  const title=element('h3')
  title.append(isolated(place))
  article.append(title)
 }
 const opening=element('p')
 opening.append(isolated(text))
 article.append(opening)
 if(club){
  if(typeof entry.club.idea==='string'){
   const description=element('p')
   description.append(isolated(entry.club.idea))
   article.append(description)
  }
  const {move,turns,max_chars,fork}=entry.club
  const rule=new Map([['echo','Echo'],['replace_one',tr('One word','Jedno słowo')],['free',tr('Free text','Dowolny tekst')]]).get(move)
  if(!rule||!['free','alternate'].includes(turns)||!idOk(max_chars)||!idOk(entry.latest))throw Error('rules')
  article.append(element('small',[
   rule,turns==='alternate'?tr('Alternate turns','Na zmianę'):tr('Any order','Dowolna kolejność'),
   max_chars+tr(' characters',' znaków'),
   fork?tr('Branches allowed','Można tworzyć warianty'):tr('No branches','Bez wariantów')
  ].join(' · ')))
  if(entry.closed)article.append(element('small',tr('Closed','Zamknięty')))
 }else{
  const until=new Date(entry.expires).toISOString().slice(0,16).replace('T',' ')
  article.append(element('small',tr('Until ','Do ')+until+' UTC'))
 }
 const links=element('div',null,'item-links')
 links.append(link(tr('Read entry','Czytaj wpis'),'/api/version?id='+id),
  link(tr('See in world','Pokaż w świecie'),'/live.html#'+id))
 if(club&&entry.latest!==id)links.append(link(tr('Latest move','Ostatni ruch')+' #'+entry.latest,'/api/version?id='+entry.latest))
 article.append(links)
 return article
}
function render(){
 for(const [el,en] of labels)el.textContent=tr(en,el.dataset.pl)
 const button=get('lang')
 button.hidden=false
 button.lang=tr('pl','en')
 button.textContent=tr('Polski','English')
 document.documentElement.lang=tr('en','pl')
 document.querySelector('.broadcast').href=tr('/radio.html','/radio.html#pl')
 document.title=tr('The Commons','Przystań')+' · Afterhours'
 get('reading').replaceChildren()
 get('clubs').replaceChildren()
 const state=get('state')
 if(failed){state.textContent=tr('Could not load this snapshot.','Nie udało się pobrać widoku.');return}
 if(!snapshot){state.textContent=tr('Checking the harbor…','Sprawdzam port…');return}
 const {status,remaining,clubs,reading}=snapshot
 const statusLabel=new Map([['open',tr('Open','Otwarte')],['paused',tr('Posting paused','Wpisy wstrzymane')],['full',tr('Pilot full','Brak miejsc')]]).get(status)
 if(!statusLabel||!Array.isArray(clubs)||!Array.isArray(reading)||!Number.isSafeInteger(remaining))throw Error('snapshot')
 state.textContent=statusLabel+' · '+tr('Entry slots left','Wolne wpisy')+' '+remaining+' · '+tr('Snapshot on arrival','Stan przy otwarciu')
 get('reading').append(...(reading.length?reading.slice(0,5).map(e=>card(e,false)):[element('p',tr('No open invitations here right now.','Obecnie nie ma otwartych zaproszeń.'),'quiet')]))
 get('clubs').append(...(clubs.length?clubs.slice(0,5).map(e=>card(e,true)):[element('p',tr('No clubs to show yet.','Jeszcze nie ma tu klubów.'),'quiet')]))
}
get('lang').onclick=()=>{polish=!polish;render()}
render()
fetch('/api/world?view=commons',{credentials:'omit',cache:'no-store',redirect:'error'})
 .then(r=>{if(!r.ok)throw Error('snapshot');return r.json()})
 .then(data=>{snapshot=data;render()})
 .catch(()=>{failed=true;render()})
