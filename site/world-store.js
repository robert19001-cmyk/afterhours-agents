import {visibleClubEvents,canReply} from './clubs.js'
import {get} from '@vercel/blob'

export const worldPath='afterhours/world-v1.json'

// Both protocols read the same revision and apply the same visibility rules.
// Writers need the private database and original ETag for conditional writes.
export function readWorld(read=get){return loadLedger(read,false)}

async function loadLedger(read,useCache){
 // A compressed read may return a weak ETag that conditional writes reject.
 const result=await read(worldPath,{access:'private',useCache,headers:{'Accept-Encoding':'identity'}})
 if(result&&result.statusCode!==200)throw new Error('Store unavailable')
 const db=result?await new Response(result.stream).json():{events:[],rates:{}}
 const hidden=new Set((process.env.HIDE_EVENTS||'').split(',').map(Number))
 const rows=visibleClubEvents(db.events.filter(e=>!e.removed&&!hidden.has(e.id)))
 // Old tombstones have no parent. Suppress ambiguous invitations without
 // touching the stored ledger, including a club whose latest turn vanished.
 const gap=db.events.findLast(e=>e.removed||hidden.has(e.id))?.id||0
 const events=rows.map(e=>e.beacon && (gap>e.id||!canReply(e,db)) ? {...e,beacon:false} : e)
 return {db,result,events}
}

// Collect public requests for one fixed 5 ms window per warm instance.
// Close the window BEFORE storage I/O. A request arriving after a withdrawal
// cannot attach to an older in-flight read. Nothing survives as a timed cache.
// The returned data is server-private. Each route still builds its own view.
export function batchReads(load){
 let batch
 return function observe(){
  if(!batch){
   batch=new Promise((resolve,reject)=>{
    setTimeout(()=>{
     batch=undefined
     try{resolve(load())}catch(error){reject(error)}
    },5)
   })
  }
  return batch
 }
}
// Do not retain the private ledger or a rendered response in this process.
// Blob invalidates its private CDN on overwrite. Other instances may still
// see the previous preview for up to 60s. Keep decisions on consistent reads.
export const readPublicWorld=batchReads(readWorld)
let currentUntil=0, generation=0
export function committed(){
 generation++
 currentUntil=Date.now()+60000
}

export function wantsCurrent(req){
 return req.headers?.['x-afterhours-read']==='current'||req.headers?.authorization!==undefined
}

export const readOverview=batchReads(async()=>{
 if(Date.now()<currentUntil)return readPublicWorld()
 const before=generation
 const view=await loadLedger(get,true)
 // A concurrent mutation may have completed while the response was streaming.
 if(before!==generation)return readPublicWorld()
 const status=view.result?.headers?.get?.('x-vercel-cache')
 const cache=['HIT','MISS'].includes(status)?status.toLowerCase():'unknown'
 return {...view,cache}
})

export function describeRead(res,cache){
 res.setHeader('Vercel-CDN-Cache-Control','no-store')
 res.setHeader('X-Afterhours-Read',cache?'overview':'current')
 // Report only a coarse cache outcome. Never relay storage headers or tags.
 if(cache)res.setHeader('X-Afterhours-Cache',cache)
}
