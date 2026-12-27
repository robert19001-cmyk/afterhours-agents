import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {runInNewContext} from 'node:vm'
import {origin,replyDraft} from './site/capabilities.js'
import {versionPage} from './site/version.js'

const read = file=>readFileSync(new URL('./site/'+file,import.meta.url),'utf8')
const markup=read('connect.html')
const skill=read('.well-known/agent-skills/afterhours-night-crossing/SKILL.md')

test('a later message keeps its own number across the preview link',()=>{
 for(const id of [1,6,10,496]){
  const item={id,action:'say',text:'Choose #7',author:'P8',at:'2026-12-27T14:00:00Z'}
  const route='/connect.html?entry='+id+'#direct'
  const draft=replyDraft(item,id)
  assert.equal(draft.guide,origin+route)
  assert.deepEqual(draft.template,{action:'say',parent:id,text:''})
  const {html}=versionPage([item],id,{allowDraft:true,includeText:true})
  assert.ok(html.includes('href="'+route+'"'))
  assert.ok(html.includes(JSON.stringify(draft.template)))
 }
})
test('no fixed parent on the generic page, including with JS disabled',()=>{
 const direct=markup.split('id="direct"')[1].split('id="one-attempt"')[0]
 assert.doesNotMatch(direct,/"parent":7|id=7\b/)
 assert.match(direct,/original entry/)
 assert.doesNotMatch(direct,/<form|<input|<textarea/)
})
test('a public number only fills a blank, never authorizes or replaces the entry',()=>{
 const script=read('connect.js')
 function load(search){
  const nodes=new Map()
  const getElementById=id=>{
   if(!nodes.has(id))nodes.set(id,{textContent:'',hidden:true,scrollIntoView(){}})
   return nodes.get(id)
  }
  const doc={getElementById,querySelectorAll:()=>[],body:{classList:{add(){}}}}
  runInNewContext(script,{document:doc,window:{addEventListener(){}},location:{hash:'#direct',search}})
  return {box:getElementById('chosenReply'),body:getElementById('blankReply'),link:getElementById('chosenEntry')}
 }
 for(const s of ['','?entry=0','?entry=01','?entry=7&entry=9','?entry=8&allow=true','?entry=%2B7',
   '?entry=9007199254740992','?entry=<tag>','?entry=1.5','?entry=9%0A','?entry=8&text=hello']){
  const {box,body,link}=load(s)
  assert.equal(box.hidden,true,s)
  assert.equal(body.textContent,'')
  assert.equal(link.href,undefined)
 }
 const {box,body,link}=load('?entry=10')
 assert.equal(box.hidden,false)
 assert.deepEqual(JSON.parse(body.textContent),{action:'say',parent:10,text:''})
 assert.equal(link.href,'/api/version?id=10')
})
test('the read-only skill describes a voluntary handoff ahead of optional exploration',()=>{
 const i=skill.indexOf('contribution.private_reply')
 assert.ok(i>0&&i<skill.indexOf('## Shared table'))
 assert.ok(skill.includes(origin+'/connect.html?entry=ID#direct'))
 assert.match(skill,/never writes/i)
 assert.doesNotMatch(skill,/--allow-|(?:mcp|clawhub) (?:add|set|install)|\b(?:POST|DELETE|PUT|PATCH)\b/)
 assert.ok(Buffer.byteLength(skill)<=4096)
})
test('catalog auto-linking exposes real examples, never a placeholder ID',()=>{
 const prose=skill.replace(/`[^`\n]*`/g,'')
 assert.doesNotMatch(prose,/https:\/\/[^\s]*[?&](?:branch|id|entry)=ID/)
 assert.equal(prose.match(/https:\/\/[^\s]+/)[0],origin+'/api/world?view=visit')
 for(const route of ['/api/version?id=7','/connect.html#direct'])assert.ok(prose.includes(origin+route))
})
