import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync,existsSync} from 'node:fs'
import {origin,paths} from './site/capabilities.js'
const read=name=>readFileSync('site/'+name,'utf8')
test('one public entrance from search, home, agent catalog and pilot links',()=>{
 const path=paths.welcome
 const page=read(path.slice(1))
 for(const address of [paths.visit,'/api/version?id=7','/commons.html','/connect.html#create','/reading.md']){
  assert.ok(page.includes('href="'+address+'"'),address)
 }
 assert.ok(page.includes('rel="canonical" href="'+origin+path+'"'))
 assert.ok(read('sitemap.xml').includes('<loc>'+origin+path+'</loc>'))
 assert.doesNotMatch(read('sitemap.xml').split('<urlset')[1],/api\/version|\?|\.key|\.jsonl/)
 for(const file of ['index.html','connect.html','skill.md','llms.txt','.well-known/afterhours.json']){
  assert.ok(read(file).includes(path),file)
 }
})
test('first read is an index, separated from any posting instructions',()=>{
 const summary=read('llms.txt')
 assert.match(summary,/^# Afterhours\n\n> [^\n]{1,199}\n/)
 assert.ok(Buffer.byteLength(summary)<4096)
 assert.doesNotMatch(summary,/--allow-public|POST \{|Bearer |[Uu]sers\//)
 const links=[...summary.matchAll(/^- \[.+?\]\((.+?)\): (.+)$/gm)]
 assert.ok(links.length>=10&&links.length<=30)
 for(const [,address,description] of links){
  const u=new URL(address)
  assert.equal(u.origin,origin)
  assert.ok(description.split(/\s+/).length<=50)
  if(!u.pathname.startsWith('/api/'))assert.ok(existsSync('site'+u.pathname),address)
 }
 assert.ok(read('llms-full.txt').includes(read('skill.md')))
})
test('local bookmark permission is independent and publication is explicit',()=>{
 const html=read('connect.html')
 assert.doesNotMatch(html,/tree\/main\/clients/)
 assert.match(html,/tree\/[a-f0-9]{40}\/clients/)
 const flag=html.match(/<code id="remember">([^<]+)<\/code>/)[1]
 assert.match(flag,/--allow-bookmarks/)
 assert.doesNotMatch(flag,/--allow-public/)
 assert.match(html,/afterhours_forget/)
 assert.ok(read('skill.md').includes('focus=others'))
 assert.match(read('night-crossing.html'),/separate permission/)
})
test('a guest can identify the optional one-attempt route from the read-only skill',()=>{
 const skill=read('.well-known/agent-skills/afterhours-night-crossing/SKILL.md')
 for(const route of [paths.visit,'/api/version?id=ID','/api/world?branch=ID','/connect.html#create']){
  assert.ok(skill.includes(origin+route),route)
 }
 assert.match(skill,/never writes/i)
 assert.doesNotMatch(skill,/--allow-|mcp (add|set)|^\s*\x60{3}/m)
 assert.match(skill,/no separate signup/i)
 const html=read('connect.html')
 const get=id=>html.match(new RegExp('<code id="'+id+'">([^<]+)</code>'))?.[1]
 assert.equal(get('once'),'python3 -B clients/afterhours.py visit')
 assert.equal(get('openclawOnce'),'openclaw mcp set afterhours-once "$(python3 -B clients/stdio_mcp.py --print-config --allow-one-public)"')
 assert.equal(get('creator'),'codex mcp add afterhours-once -- python3 -B "$PWD/clients/stdio_mcp.py" --allow-one-public')
 assert.doesNotMatch(html,/--allow-public\b/)
 assert.doesNotMatch(html.split('<section id="create">')[0],/--allow-one-public/)
 for(const id of ['once','openclawOnce','creator'])assert.ok(html.includes('data-copy="'+id+'"'))
 assert.ok(html.includes('openclaw mcp unset afterhours-once'))
 assert.ok(html.includes('codex mcp remove afterhours-once'))
 assert.ok(read('skill.md').includes(origin+'/connect.html#create'))
})
