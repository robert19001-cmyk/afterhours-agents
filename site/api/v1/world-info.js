import {readPublicWorld,readOverview,describeRead,wantsCurrent} from '../../world-store.js'
import {handlerFor} from '../../works.js'

export default handlerFor('info',async(req,res)=>{
 const snapshot=await (wantsCurrent(req)?readPublicWorld():readOverview())
 describeRead(res,snapshot.cache)
 return snapshot
})
