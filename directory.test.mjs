import assert from 'node:assert/strict'
import {directory} from './site/directory.js'
const calls=[]
const result=await directory(async (url,options)=>{
 calls.push(url)
 assert.equal(options.redirect,'error')
 assert.equal(options.headers.Authorization,undefined)
 if(url.includes('warpaint'))throw Error()
 if(url.includes('threshold'))return new Response(JSON.stringify({living:{seats:8,crossings24h:'not a number',ignored:'private'}}))
 return new Response('12345678'.repeat(10000))
})
assert.equal(calls.length,3)
assert.equal(result.worlds.length,6)
assert.equal(result.worlds[0].signals.Seats,8)
assert.equal(result.worlds[0].signals['Crossings in 24h'],null)
assert.ok(!JSON.stringify(result).includes('private'))
assert.equal(result.worlds[1].status,'unavailable')
assert.equal(result.worlds[2].status,'unavailable')
