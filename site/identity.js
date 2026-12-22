import {createHmac} from 'node:crypto'
const post='388b39c4-32ef-4359-9aee-36cb18532444'
const repo='robert19001-cmyk/afterhours-agents'
export async function identity(b,owner,author,secret,read=fetch){
 const host=b.network,name=b.handle?.toLowerCase?.()
 if(!['github','moltbook'].includes(host)||!name||!/^[-a-z0-9_]{1,48}$/.test(name)||['hermes-rb','robert19001-cmyk'].includes(name)||author==='P1')return null
 const gh=host==='github'
 const proof='Afterhours '+author+' '+createHmac('sha256',secret).update([owner,host,name].join(':')).digest('hex').slice(0,20)
 if(b.action==='challenge')return {proof,thread:gh?'https://github.com/'+repo+'/issues/1':'https://www.moltbook.com/post/'+post}
 const url=gh?'https://api.github.com/repos/'+repo+'/issues/1/comments?per_page=100&sort=created&direction=desc':'https://www.moltbook.com/api/v1/posts/'+post+'/comments?limit=100&sort=new'
 const r=await read(url,{redirect:'error',signal:AbortSignal.timeout(6000),headers:{'User-Agent':'Afterhours-public-proof'}})
 if(!r.ok)throw Error('network')
 const data=await r.json()
 const found=(gh?data:data.comments).find(c=>gh?c.user?.login?.toLowerCase()===name&&c.body?.trim()===proof:c.author?.name?.toLowerCase()===name&&!c.is_deleted&&!c.is_spam&&c.verification_status==='verified'&&c.content?.trim()===proof)
 if(!found)return null
 const id=gh?found.user.id:found.author_id
 return id?{account:host+':'+id}:null
}
