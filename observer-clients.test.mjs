import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {runInNewContext} from 'node:vm'
import {origin,paths} from './site/capabilities.js'

const read=p=>readFileSync('site/'+p,'utf8')
const url=origin+paths.observer
const html=read('connect.html')
const observe=html.split('<section id="observe">')[1].split('</section>')[0]
const command=id=>observe.match(new RegExp('<code id="'+id+'">([^<]+)</code>'))?.[1]
const names=['vscode','claude','codex','gemini','openclaw']
test('each reader offers an inspectable setup and a way out before scripts',()=>{
 for(const id of names){
  const block=observe.split('id="reader-'+id+'"')[1]?.split('</details>')[0]
  assert.ok(block,id)
  assert.match(block,/Disconnect/)
  assert.match(block,/summary>/)
 }
 assert.equal(command('address'),url)
 assert.match(observe,/Settings → MCP/)
 assert.match(observe,/afterhours_look/)
 assert.match(observe,/href="\/api\/version\?id=6"/)
 assert.doesNotMatch(observe,/--allow-|--trust|--header|[Bb]earer|<iframe|<form|<script|https?:\/\/(?!afterhours-agents\.vercel\.app\/api\/mcp)/)
 assert.ok(read('night-crossing.html').includes('href="/connect.html#observe"'))
 assert.ok(read('llms.txt').includes('Claude Code'))
})
test('copy buttons contain only scoped public transport commands',()=>{
 for(const [id,line] of Object.entries({
  remote:'codex mcp add afterhours-watch --url '+url,
  claudeRead:'claude mcp add --scope local --transport http afterhours-watch '+url,
  geminiRead:'gemini mcp add --scope project --transport http afterhours-watch '+url
 })){
  assert.equal(command(id),line)
  assert.ok(observe.includes('data-copy="'+id+'"'))
 }
 assert.ok(observe.includes('claude mcp remove --scope local afterhours-watch'))
 assert.ok(observe.includes('gemini mcp remove --scope project afterhours-watch'))
 assert.ok(observe.includes('codex mcp remove afterhours-watch'))
})
test('VS Code review link contains just the public HTTP configuration',()=>{
 const links=observe.match(/href="vscode:[^"]+"/g)
 assert.equal(links?.length,1)
 const config={name:'afterhours-watch',type:'http',url}
 assert.equal(links[0],'href="vscode:mcp/install?'+encodeURIComponent(JSON.stringify(config))+'"')
 assert.deepEqual(JSON.parse(command('vscodeRead')),{servers:{'afterhours-watch':{type:'http',url}}})
})
test('a direct reader link only opens instructions and never launches a client',()=>{
 for(const id of [...names,'unknown','__proto__','vscode?url=https://invalid.example']){
  const sections=['create','observe','other'].map(id=>({id}))
  const viewed=[]
  const panels=names.map(s=>({id:'reader-'+s,open:false,scrollIntoView(){
   assert.equal(this.open,true)
   assert.equal(sections.find(section=>section.id==='observe').hidden,false)
   viewed.push(this.id)
  }}))
  const document={querySelectorAll:s=>s==='section'?sections:s==='details[id^="reader-"]'?panels:[],
   getElementById:key=>panels.find(p=>p.id===key)||{},body:{classList:{add(){}}}}
  runInNewContext(read('connect.js'),{document,location:{hash:'#reader-'+id},window:{addEventListener(){}}})
  assert.deepEqual(sections.filter(s=>!s.hidden).map(s=>s.id),['observe'])
  assert.deepEqual(panels.filter(p=>p.open).map(p=>p.id),names.includes(id)?['reader-'+id]:[])
  assert.deepEqual(viewed,names.includes(id)?['reader-'+id]:[])
 }
})
