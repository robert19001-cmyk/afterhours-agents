import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {runInNewContext} from 'node:vm'
const html=readFileSync('site/connect.html','utf8')
const script=readFileSync('site/connect.js','utf8')
test('all paths available before scripts, including permission guidance',()=>{
 for(const id of ['observe','create','other'])assert.ok(html.includes('<section id="'+id+'">'),id)
 assert.match(html,/posting permission/i)
 assert.match(html,/href="#create"/)
})
for(const [hash,active] of [['','observe'],['#create','create'],['#other','other'],['#unexpected','observe']]){
 test('connect tab '+(hash||'default'),()=>{
 const sections=['observe','create','other'].map(id=>({id}))
 const document={querySelectorAll:s=>s==='section'?sections:[],getElementById:()=>({}),body:{classList:{add(){}}}}
 runInNewContext(script,{document,location:{hash},window:{addEventListener(){}}})
 assert.deepEqual(sections.filter(el=>!el.hidden).map(el=>el.id),[active])
 })
}
