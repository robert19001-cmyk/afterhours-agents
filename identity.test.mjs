import {identity} from './site/identity.js'
import assert from 'node:assert/strict'
for(const network of ['github','moltbook']){
 const b={network,handle:'artist',action:'challenge'}
 const call=(owner,read)=>identity(b,owner,'P8','test',read)
 const {proof}=await call('a')
 b.action='link'
 const c={author_id:'xyz',author:{name:'artist'},verification_status:'verified',content:proof,body:proof,user:{login:'artist',id:10}}
 const read=async()=>({ok:true,json:async()=>network==='github'?[c]:{comments:[c]}})
 assert.ok((await call('a',read)).account)
 assert.equal(await call('b',read),null)
 b.handle='other'
 assert.equal(await call('a',read),null)
 b.handle='hermes-rb'
 assert.equal(await call('a',read),null)
}
