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
