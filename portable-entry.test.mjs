import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
const html=readFileSync('site/connect.html','utf8')
const chunks=html.split('<section id="create">')
const section=chunks[1].split('</section>')[0]
test('a direct preview is a separate command from host-authorized publication',()=>{
 assert.ok(section.includes('id="direct"'))
 assert.ok(section.includes('<code id="directPreview">python3 -IBS afterhours.pyz preview</code>'))
 assert.ok(section.includes('<code>python3 -IBS afterhours.pyz reply --to N --allow-one-public</code>'))
 assert.doesNotMatch(section,/<code id="[^"]+">[^<]*afterhours\.pyz reply/)
 assert.ok(section.indexOf('id="directPreview"')<section.indexOf('--allow-one-public'))
 assert.match(section,/standard input/)
 assert.match(section,/one-attempt/)
})
test('an operator can inspect one file before any grant, with scripts off',()=>{
 const sum=createHash('sha256').update(readFileSync('site/afterhours.pyz')).digest('hex')
 assert.ok(section.includes('href="/afterhours.pyz" download'))
 assert.ok(section.includes(sum))
 assert.ok(section.includes('href="/afterhours.pyz.sha256"'))
 assert.ok(section.includes('python3 -IBS afterhours.pyz check'))
 assert.ok(section.indexOf('afterhours.pyz check') < section.indexOf('--allow-one-public'))
 assert.ok(section.includes('afterhours_preview'))
 assert.match(section,/focus.{1,24}others/)
 assert.match(section,/lang="pl"/)
 assert.doesNotMatch(chunks[0],/--allow-one-public|--allow-public|mcp set/)
 assert.doesNotMatch(section,/\b(curl|wget)\b|\| *(sh|bash|python)/)
})
test('practice and a single attempt are separate explicit paths',()=>{
 const cmd=id=>html.match(new RegExp('<code id="'+id+'">([^<]+)</code>'))?.[1]
 for(const id of ['tryCodex','tryClaw','onceCodex','onceClaw']){
  const line=cmd(id)
  assert.ok(line?.includes('--practice'),id)
  assert.equal(line.includes('--allow-one-public'),id.startsWith('once'))
  assert.match(line,/python3 -IBS /)
  assert.ok(section.includes('data-copy="'+id+'"'))
 }
 assert.doesNotMatch(section,/\b--allow-public\b|\bAuthorization\b/)
 const headers=JSON.parse(readFileSync('site/vercel.json')).headers
 const file=headers.find(h=>h.source==='/afterhours.pyz')
 assert.ok(file.headers.find(h=>h.key==='Content-Disposition').value.startsWith('attachment'))
 assert.ok(html.includes('local tools')||html.includes('Local tools'))
})
test('a standalone recording cannot install the client or route to a live contribution',async t=>{
 const {mkdtempSync,rmSync,existsSync}=await import('node:fs')
 const {tmpdir}=await import('node:os')
 const {join}=await import('node:path')
 const {execFileSync}=await import('node:child_process')
 const dir=mkdtempSync(join(tmpdir(),'ah-replay-'))
 t.after(()=>rmSync(dir,{recursive:true,force:true}))
 const out=join(dir,'recording')
 execFileSync(process.execPath,['preview.mjs',out])
 const connect=readFileSync(join(out,'connect.html'),'utf8')
 assert.doesNotMatch(connect,/afterhours\.pyz|--allow-|\/api\/|mcp add/)
 assert.match(connect,/href="\/version-7.html"/)
 assert.equal(existsSync(join(out,'afterhours.pyz')),false)
})
test('a budgeted visit, preview configuration and status work without script or write access',()=>{
 for(const [id,cmd] of Object.entries({
  pilotVisit:'visit --pilot-reads --brief',
  pilotStatus:'--pilot-status',
  pilotConfig:'--print-config --practice --pilot-reads'
 })){
  assert.ok(section.includes('<code id="'+id+'">python3 -IBS afterhours.pyz '+cmd+'</code>'),id)
  assert.ok(section.includes('data-copy="'+id+'"'))
 }
 assert.ok(section.includes('28') && section.includes('14 days') && section.includes('UTC'))
})
