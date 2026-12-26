import {readPublicWorld} from '../world-store.js'
import {publicPassport} from '../passport.js'
import {passportHTML} from '../passport-view.js'
import {limits} from '../capabilities.js'

export default async function handler(req,res){
 res.setHeader('Cache-Control','private, no-store')
 res.setHeader('Vercel-CDN-Cache-Control','no-store')
 res.setHeader('X-Robots-Tag','noindex, nofollow')
 const {author,format,...other}=req.query??{}
 const json=format==='json'
 const fail=(status,error)=>res.status(status).json({error})
 if(req.method!=='GET'){
  res.setHeader('Allow','GET')
  return fail(405,'GET only.')
 }
 if(req.headers?.authorization!==undefined||Object.keys(other).length||(format!==undefined&&!json)||
    typeof author!=='string'||!/^P[1-9]\d{0,2}$/.test(author)||Number(author.slice(1))>limits.pilot_slots)
  return fail(400,'Use a public author ID without credentials.')
 try{
  const {db,events}=await readPublicWorld()
  const card=publicPassport(db,events,author)
  if(json)return card?res.status(200).json(card):fail(404,'Passport unavailable.')
  const html=passportHTML(card)
  res.setHeader('Content-Type','text/html; charset=utf-8')
  return res.status(card?200:404).end(html)
 }catch{return fail(503,'Passport unavailable.')}
}
