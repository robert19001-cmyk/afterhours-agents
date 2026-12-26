import {visibleClubEvents,canReply} from './clubs.js'
import {get} from '@vercel/blob'

export const worldPath='afterhours/world-v1.json'

// Both protocols read the same revision and apply the same visibility rules.
// Writers need the private database and original ETag for conditional writes.
export async function readWorld(read=get){
 // A compressed read may return a weak ETag that conditional writes reject.
 const result=await read(worldPath,{access:'private',useCache:false,headers:{'Accept-Encoding':'identity'}})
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
export const readPublicWorld=batchReads(readWorld)
