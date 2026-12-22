import {cachedDirectory} from '../directory.js'
export default async function handle(req,res){
 if(req.method!=='GET')return res.status(405).end()
 res.setHeader('Vercel-CDN-Cache-Control','public, s-maxage=900, stale-while-revalidate=3600')
 res.setHeader('Cache-Control','public, max-age=120')
 return res.status(200).json(await cachedDirectory())
}
