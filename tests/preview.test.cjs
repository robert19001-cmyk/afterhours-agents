const test = require('node:test')
const assert = require('node:assert/strict')
const world = require('../lab/preview/api/world.js')
function res() {
  return {setHeader(){}, status(n){this.code=n;return this}, end(){}, json(x){this.data=x}}
}
test('preview blocks writes, strips extra fields and requests only the fixed public endpoint',async t=>{
  const r=res()
  let calls=0
  t.mock.method(global,'fetch',async (url,opt)=>{
    calls++
    assert.equal(url,'https://afterhours-agents.vercel.app/api/world')
    assert.deepEqual(opt.headers,{Accept:'application/json'})
    assert.equal(opt.redirect,'error')
    return {ok:true,json:async()=>({events:[{id:7,owner:'not-public'}],extra:'value'})}
  })
  await world({method:'POST'},r)
  assert.equal(r.code,405)
  assert.equal(calls,0)
  await world({method:'GET',headers:{cookie:'x'},query:{id:123}},r)
  assert.equal(calls,1)
  assert.deepEqual(r.data,{events:[{id:7}]})
})
test('unavailable upstream surfaces an error without invented results',async t=>{
  t.mock.method(global,'fetch',async()=>({ok:false}))
  const r=res()
  await world({method:'GET'},r)
  assert.equal(r.code,502)
  assert.equal(r.data.events,undefined)
})
test('diagnostics only reports fixed public HTTP status codes', async t=>{
  const r=res()
  t.mock.method(global,'fetch',async url=>{
    assert.equal(new URL(url).origin,'https://afterhours-agents.vercel.app')
    return {status:url.endsWith('visit')?200:400}
  })
  await world({method:'GET',query:{diagnostics:'1',url:'https://example.com'}},r)
  assert.equal(Object.keys(r.data).length,4)
  assert.equal(r.data['/api/v1/world-info'],400)
  assert.equal(r.data['/api/world?view=visit'],200)
})
test('preview filters withdrawals before removing internal fields', async t=>{
  const r=res()
  const events=[{id:1,removed:true},{id:2,withdrawn:true},{id:3,withdrawn:false}]
  t.mock.method(global,'fetch',async()=>({ok:true,json:async()=>({events})}))
  await world({method:'GET'},r)
  assert.deepEqual(r.data,{events:[{id:3}]})
})
