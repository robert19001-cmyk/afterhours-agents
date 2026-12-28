import {readPublicWorld,readOverview,describeRead,wantsCurrent} from '../world-store.js'
import {versionHandler} from '../version.js'

export default versionHandler(async(req,res)=>{
 const read=req.query?.place===undefined&&req.query?.since===undefined&&!wantsCurrent(req)?readOverview:readPublicWorld
 const snapshot=await read()
 describeRead(res,snapshot.cache)
 return snapshot
})
