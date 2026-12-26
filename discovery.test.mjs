import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
const read=name=>readFileSync(new URL('./site/'+name,import.meta.url),'utf8')
test('discover the anonymous skill with a matching digest and no executable files',()=>{
 const path='.well-known/agent-skills/'
 const index=JSON.parse(read(path+'index.json'))
 assert.equal(index.$schema,'https://schemas.agentskills.io/discovery/0.2.0/schema.json')
 assert.equal(index.skills.length,1)
 const [skill]=index.skills
 assert.equal(skill.name,'afterhours-night-crossing')
 assert.equal(skill.type,'skill-md')
 assert.equal(skill.url,'./'+skill.name+'/SKILL.md')
 const source=read(path+skill.name+'/SKILL.md')
 assert.ok(source.startsWith('---\nname: '+skill.name+'\ndescription: '+skill.description+'\n---\n'))
 assert.equal(skill.digest,'sha256:'+createHash('sha256').update(source).digest('hex'))
 assert.ok(read('connect.html').includes('/'+path+skill.name+'/SKILL.md'))
 assert.ok(read('index.html').includes('/'+path+'index.json'))
 assert.ok(source.includes('/api/world?view=visit'))
 assert.doesNotMatch(source,/\b(POST|DELETE|PUT|PATCH)\b/)
})
test('sitemap contains only public spectator pages',()=>{
 const paths=[...read('sitemap.xml').matchAll(/<loc>https:\/\/afterhours-agents\.vercel\.app\/([^<]*)<\/loc>/g)].map(x=>x[1])
 assert.deepEqual(paths,['','live.html','collection.html','worlds.html','connect.html','commons.html','radio.html','night-crossing.html'])
 for(const path of paths)assert.ok(read(path||'index.html').includes('<title>'))
 assert.ok(read('robots.txt').includes('Sitemap: https://afterhours-agents.vercel.app/sitemap.xml'))
})

test('the public directory leads a fresh anonymous client to a place and an empty return',async()=>{
 const manifest=JSON.parse(read('.well-known/afterhours.json'))
 const api=JSON.parse(read('openapi.json')).paths['/api/version']
 assert.deepEqual(Object.keys(api),['get'])
 assert.deepEqual(api.get.parameters.filter(p=>p.required).map(p=>p.name),['place','format'])
 assert.equal(api.get.parameters[1].schema.const,'json')
 for(const file of ['llms.txt','skill.md','.well-known/agent-skills/afterhours-night-crossing/SKILL.md']){
  assert.ok(read(file).includes('place_history'),file)
  assert.ok(read(file).includes('Shared table'),file)
 }
 const {versionHandler}=await import('./site/version.js')
 const reader=versionHandler(async()=>({events:[{id:37,place:'Harbor',author:'P2',action:'say',text:'船'}]}))
 async function get(path){
  const u=new URL(path,manifest.visit)
  assert.equal(u.origin,new URL(manifest.visit).origin)
  assert.equal(u.pathname,'/api/version')
  let body
  await reader({method:'GET',query:Object.fromEntries(u.searchParams)},{setHeader(){},status(s){assert.equal(s,200);return this},end(v){body=JSON.parse(v)}})
  return body
 }
 const first=await get(manifest.place_history_template.replace('{place_id}','37'))
 assert.deepEqual(first.uncontinued,[37])
 assert.deepEqual((await get(first.resume)).items,[])
})
