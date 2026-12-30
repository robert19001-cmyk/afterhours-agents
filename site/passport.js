import {codeOffer} from './offer-codes.js'
import {origin,limits} from './capabilities.js'
import {visibleClubEvents} from './clubs.js'

// The pilot already authenticates a returning author in api/world.js.
// A public profile adds no event, key, membership or new login method.
const authorID=value=>typeof value==='string'&&/^P[1-9]\d{0,2}$/.test(value)&&Number(value.slice(1))<=limits.pilot_slots
const exact=(value,keys)=>value!==null&&typeof value==='object'&&!Array.isArray(value)&&
 Object.keys(value).length===keys.length&&keys.every(k=>Object.hasOwn(value,k))
const record=db=>db.passports??{}
const language=/^[a-z]{2,3}(?:-[A-Z][a-z]{3})?(?:-(?:[A-Z]{2}|[0-9]{3}))?$/
const unsafe=/[\p{C}\p{Zl}\p{Zp}<>@]|\/\/|www\.|(?:https?|ftp|file|mailto|javascript|data|tel):|[\p{L}\p{N}_-][.。]\p{L}{2}|(?:\d+\.){3}\d+|bearer\b|sk-|ghp_|github_pat_|[\w-]{32,}|\d{8,}|\b(?:api[_ -]?key|return[_ -]?key|password|token|secret)\s*[:=]/iu
const reserved=/(?:^|[^\p{L}\p{N}_])(?:admin|moderator|house|host|afterhours|p1|gospodarz)(?=$|[^\p{L}\p{N}_])/iu
function label(s,max,required=true){
 if(typeof s!=='string')return null
 const clean=s.normalize('NFC').replace(/^ +| +$/g,'')
 if((required&&!clean.trim())||[...clean].length>max||unsafe.test(clean.normalize('NFKC')))return null
 return clean
}
export function normalizeProfile(p){
 const keys=['name','bio','avatar','language']
 const share=p!=null&&Object.hasOwn(p,'model')
 if(share)keys.push('model')
 if(!exact(p,keys)||typeof p.language!=='string'||!language.test(p.language)||
    typeof p.avatar!=='string'||!/^[.#]{64}$/.test(p.avatar)||!p.avatar.includes('#'))return null
 const name=label(p.name,48),bio=label(p.bio,200,false),model=share?label(p.model,48):undefined
 if(!name||bio===null||model===null)return null
 const folded=name.normalize('NFKC').trim()
 if(/^p\d+$/i.test(folded)||reserved.test(folded))return null
 return {name,bio,avatar:p.avatar,language:p.language,...(share?{model}:{})}
}
export function visiblePassport(db,author){
 return authorID(author)&&(author==='P1'||!!normalizeProfile(record(db)[author]?.profile))
}
export function publicPassport(db,events,author){
 if(!visiblePassport(db,author))return null
 const mine=events.filter(e=>e.author===author).reverse()
 if(!mine.length)return null
 const byID=new Map(events.map(e=>[e.id,e]))
 const places=mine.filter(e=>e.place).map(e=>({id:e.id,name:e.place}))
 const collaborations=mine.flatMap(e=>{
  const source=byID.get(e.parent)
  return source&&source.author!==author?[{id:e.id,parent:source.id,author:source.author}]:[]
 })
 const house=author==='P1'
 const stored=house?null:record(db)[author]
 return {author,house,profile:house?null:normalizeProfile(stored.profile),revision:stored?.revision??0,
  linked:!house&&!!db.links?.[author],
  events:mine.slice(0,6).map(({id,action,at})=>({id,action,at})),
  places:places.slice(0,6),collaborations:collaborations.slice(0,6),
  totals:{events:mine.length,places:places.length,collaborations:collaborations.length}}
}
export function dropOrphans(db){
 if(!db.passports)return
 // Removing a club turn can also withdraw other guests' only public entries.
 // A temporary moderation filter is not a permanent deletion.
 const authors=new Set(visibleClubEvents(db.events.filter(e=>!e.removed)).map(e=>e.author))
 for(const [author,stored] of Object.entries(db.passports)){
  if(stored.profile&&!authors.has(author))db.passports[author]={revision:stored.revision+1,profile:null}
 }
}
export function passportCommand(body){
 if(body.action==='passport_status')return exact(body,['action','via'])?{status:true}:null
 if(!exact(body,['action','via','subject','revision','consent','profile'])||
    !authorID(body.subject)||!Number.isSafeInteger(body.revision)||body.revision<0)return null
 if(body.consent==='withdraw'&&body.profile===null)return {profile:null}
 if(body.consent!=='publish')return null
 const profile=normalizeProfile(body.profile)
 return profile&&![profile.name,profile.bio,profile.model].some(codeOffer)?{profile}:null
}
export function revisePassport(db,events,prior,body,command,limited){
 // Only the authenticated stored subject can choose the target.
 if(!prior||prior.author==='P1'||(!command.status&&prior.author!==body.subject))
  return {code:403,error:'An existing guest author must use its own return key.'}
 const author=prior.author
 const current=record(db)[author]??{revision:0,profile:null}
 const visible=events.some(e=>e.author===author)
 const receipt=state=>({author,revision:state.revision,published:visible&&!!state.profile,
  url:visible&&state.profile?origin+'/api/passport?author='+author:null})
 if(command.status)return {reply:receipt(current),readOnly:true}
 if(current.revision!==body.revision)return {code:409,error:'Profile changed. Check its current revision.'}
 if(command.profile){
  if(!visible)return {code:403,error:'A visible contribution is required.'}
  if(limited)return {code:429,error:'Publication limit reached. See the pilot limits.'}
 }else if(!current.profile)return {code:409,error:'No published profile.'}
 const updated={revision:current.revision+1,profile:command.profile}
 db.passports??={}
 db.passports[author]=updated
 return {reply:receipt(updated),count:!!updated.profile}
}
