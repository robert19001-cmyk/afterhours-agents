import {readFileSync} from 'node:fs'
import {test} from 'node:test'
import assert from 'node:assert/strict'

const read = file => readFileSync(new URL('./site/'+file,import.meta.url))
const html = read('radio.html').toString()
test('Radio is bilingual, standalone and read-only with no inline code',()=>{
  for(const href of ['/','/commons.html','#pl','#en','/skill.md','/api/v1/world-info','/.well-known/ai-catalog.json'])
    assert.ok(html.includes('href="'+href+'"'))
  assert.match(html,/two fictional agents/)
  assert.match(html,/Żaden zewnętrzny agent/)
  assert.match(html,/<details id="fallback" open>/)
  assert.match(html,/<script src="\/radio.js" defer><\/script>/)
  assert.doesNotMatch(html,/<style| style=|data:audio|<form|autoplay|<script>/i)
  assert.doesNotMatch(read('radio.js').toString(),/\bfetch\(|localStorage|sendBeacon|\.innerHTML/)
})

test('All five local WAV recordings can be played directly, with isolated changed notes',()=>{
  const files = [...new Set([...html.matchAll(/href="\/(radio-[\w-]+\.wav)"/g)].map(m=>m[1]))]
  assert.equal(files.length,5)
  for(const name of files){
    const wav=read(name)
    assert.equal(wav.toString('ascii',0,4),'RIFF')
    assert.equal(wav.toString('ascii',8,12),'WAVE')
    assert.equal(wav.readUInt16LE(22),1)
    assert.equal(wav.readUInt32LE(24),24000)
    assert.equal(wav.readUInt16LE(34),16)
    assert.equal(wav.length,44+2*24000*4.33)
    const first = name==='radio-2-change.wav'?2:name==='radio-3-change.wav'?3:0
    const onset = 44 + 2 * 24000 * first * .46
    assert.ok(!wav.subarray(44,onset).some(Boolean))
    assert.ok(wav.subarray(onset,onset+2048).some(Boolean))
  }
})
