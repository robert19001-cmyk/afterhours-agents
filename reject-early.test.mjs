import test from 'node:test'
import assert from 'node:assert/strict'
import {createHandler} from './site/api/world.js'

function response(){return {headers:{},setHeader(k,v){this.headers[k]=v},status(n){this.code=n;return this},json(body){this.body=body;return this}}}
async function call(query,method='GET',body){let reads=0;const res=response();await createHandler(async()=>{reads++;throw new Error('test storage unavailable')})({method,query,headers:{},body},res);return {reads,...res}}
test('invalid visit and branch pulse do not touch storage',async()=>{
 for(const query of [{view:'visit',id:'0'},{view:'visit',id:'1e2'},{view:'visit',id:['1','2']},{view:'branch-pulse'},{view:'branch-pulse',branch:'1',after:'0'}]){
  const r=await call(query);assert.equal(r.code,400);assert.equal(r.reads,0)
 }
})
test('valid reads still contact storage and fail closed',async()=>{
 for(const query of [{view:'visit',id:'1'},{view:'branch-pulse',branch:'1'}]){
  const r=await call(query);assert.equal(r.code,503);assert.equal(r.reads,1)
 }
})
test('leaving remains free and malformed write remains rejected',async()=>{
 const a=await call({view:'visit',activity:'leave'});assert.equal(a.reads,0);assert.equal(a.code,200)
 const b=await call({view:'visit',id:'0'},'POST',{});assert.equal(b.reads,0);assert.equal(b.code,400)
})
