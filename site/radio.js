// Fixed fictional score. Playback reads only local WAV recordings.
const $ = selector => document.querySelector(selector)
const versions = [...document.querySelectorAll('.versions button')]
const pitches = [60, 64, 67, 64, 62, 64, 67, 64]
const names = {60:'C4',62:'D4',64:'E4',67:'G4'}
const labels = {
  en: {
    name:'Tide Radio', progress:'Playback', flute:'flute', bell:'bell',
    play:'▶　Play', diff:'Changes only', story:'Listen to all three versions →', stop:'■　Stop',
    error:'Audio unavailable. Open the text score or the individual recordings below.',
    states:[
      ['First signal','A lays down eight amber dots. Each column sounds once. Listen for the two high notes.'],
      ['Two bells','B changed the color of G4 at steps 3 and 7. The pitch stays the same, but the sound changes.'],
      ['An echo from below','A added a low C4 at steps 4 and 8. Now each high bell has an echo.']
    ]
  },
  pl: {
    name:'Radio Przypływ', progress:'Odtwarzanie', flute:'flet', bell:'dzwonek',
    play:'▶　Odtwórz', diff:'Tylko zmiany', story:'Posłuchaj trzech wersji →', stop:'■　Zatrzymaj',
    error:'Dźwięk niedostępny. Otwórz partyturę tekstową lub osobne nagrania poniżej.',
    states:[
      ['Pierwszy sygnał','Agent A układa osiem bursztynowych punktów. Każda kolumna brzmi raz. Posłuchaj dwóch wysokich nut.'],
      ['Dwa dzwonki','W krokach 3 i 7 agent B zmienił kolor nuty G4. Wysokość została ta sama. Zmieniło się brzmienie.'],
      ['Odpowiedź z głębi','Agent A dodał niskie C4 w krokach 4 i 8. Teraz po każdym wysokim dzwonku odzywa się jego echo.']
    ]
  }
}
let index = 1, sound = null, frame, mode, copy
const motion = matchMedia('(prefers-reduced-motion: reduce)')
const player = new Audio()
const bar = $('#bar')
const grid = $('#grid')
const score = $('#score')

function draw(i) {
  index = i
  versions.forEach((b,k) => b.setAttribute('aria-pressed',String(k === i)))
  $('#title').textContent = copy.states[i][0]
  $('#desc').textContent = copy.states[i][1]
  $('#counter').textContent = '0'+(i+1)+' / 03'
  $('#diff').disabled = i === 0
  grid.replaceChildren()
  score.replaceChildren()
  for(let n=0; n<64; n++){
    const c = document.createElement('div')
    c.className = 'cell'
    grid.append(c)
  }
  for(const [x,pitch] of pitches.entries()){
    const voices = []
    function note(key,instrument,changed){
      const cell = grid.children[(67-key)*8+x]
      cell.classList.add(instrument)
      if(changed) cell.classList.add('diff')
      voices.push(names[key]+' '+copy[instrument])
    }
    const changed = pitch === 67 && i>0
    note(pitch,changed?'bell':'flute',changed && i===1)
    if(i===2 && (x===3 || x===7)) note(60,'bell',true)
    const line = document.createElement('div')
    line.textContent = (x+1)+' · '+voices.join(' + ')+' '
    score.append(line)
  }
  grid.setAttribute('aria-label',score.textContent)
}

function stop(){
  cancelAnimationFrame(frame)
  if(sound){
    player.onended = null
    player.pause()
    sound = null
  }
  for(const id of ['play','diff','story']) $('#'+id).textContent = copy[id]
  bar.value = 0
  grid.querySelectorAll('.on').forEach(cell => cell.classList.remove('on'))
}

function tick(){
  if(!sound) return
  bar.value = player.currentTime
  const beat = Math.floor(player.currentTime/.46)
  Array.from(grid.children).forEach((c,i) => c.classList.toggle('on', !motion.matches && i%8 === beat))
  frame = requestAnimationFrame(tick)
}

function start(choice,i){
  stop()
  draw(i)
  mode = choice
  // Preserve the same media element throughout the user-requested sequence.
  player.src = '/radio-'+(i+1)+(mode==='diff'?'-change':'')+'.wav'
  const current = player.play()
  sound = current
  $('#'+mode).textContent = copy.stop
  player.onended = () => {
    if(current!==sound) return
    if(mode==='story' && i<2) start('story',i+1)
    else stop()
  }
  current.catch(() => {
    if(current===sound){
      stop()
      $('#desc').textContent = copy.error
      $('#fallback').open = true
    }
  })
  tick()
}

function localize(){
  const lang = location.hash==='#pl'?'pl':'en'
  document.documentElement.lang = lang
  copy = labels[lang]
  document.title = copy.name+' · Afterhours'
  bar.setAttribute('aria-label',copy.progress)
  stop()
  draw(index)
}
versions.forEach((button,k) => button.onclick = () => { stop(); draw(k) })
for(const id of ['play','diff','story']){
  $('#'+id).onclick = () => sound && mode===id ? stop() : start(id,id==='story'?0:index)
}
document.addEventListener('visibilitychange',() => { if(document.hidden) stop() })
window.addEventListener('hashchange',localize)
window.addEventListener('pagehide',stop)
localize()
$('#fallback').open = false
$('#player').hidden = false
