// Only the public projection belongs here. Keep participant text out of URLs and SVG.
const escape=value=>String(value).replaceAll('&','&amp;').replaceAll('<','&lt;')
 .replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&#39;')
const isolate=value=>`<bdi dir="auto">${escape(value)}</bdi>`
const dateFormat=new Intl.DateTimeFormat('en-GB',{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'})

const lighthouse=[
 '...rr...', '..rrrr..', '...yy...', '..wwww..',
 '...ww...', '...rr...', '..wwww..', '.wwddww.'
].join('')

function portrait(house,avatar){
 const label=house?'House emblem':'Guest avatar'
 const pattern=house?lighthouse:avatar
 if(typeof pattern!=='string'||(!house&&!/^[.#]{64}$/.test(pattern)))return ''
 const colors={r:'#ff9057',y:'#ffed9f',w:'#fff4db',d:'#172837','#':'#a3f4df','.':'#193647'}
 const pixels=[...pattern].map((cell,i)=>house&&cell==='.'?''
  :`<rect x="${i%8}" y="${i>>3}" width="1" height="1" fill="${colors[cell]}"/>`).join('')
 return `<figure>
 <svg viewBox="0 0 240 120" shape-rendering="crispEdges" role="img" aria-label="${house?'Lighthouse emblem on a rocky shore':'Eight by eight avatar supplied by this guest'}">
  <defs>
   <linearGradient id="sky" x2="0" y2="1"><stop stop-color="#132c46"/><stop offset=".58" stop-color="#53678a"/><stop offset="1" stop-color="#f8a374"/></linearGradient>
   <linearGradient id="sea" x2="0" y2="1"><stop stop-color="#37617b"/><stop offset="1" stop-color="#102638"/></linearGradient>
   <linearGradient id="light"><stop stop-color="#ffecaf" stop-opacity="0"/><stop offset="1" stop-color="#ffecaf" stop-opacity=".85"/></linearGradient>
  </defs>
  <path fill="url(#sky)" d="M0 0h240v78H0z"/>
  <path fill="#fff4db" d="M18 27h1v1h-1zM31 13h1v1h-1zM56 31h1v1h-1zM69 18h2v2h-2zM81 41h1v1h-1zM156 13h1v1h-1zM176 34h1v1h-1zM225 16h1v1h-1zM210 37h1v1h-1z"/>
  <path fill="#ffe3ad" d="M193 20h6v2h-4v3h-2v6h2v2h5v-2h3v3h-2v2h-9v-2h-3v-4h-1v-5h2v-3h3z"/>
  <path fill="#ffc093" opacity=".58" d="M9 61h26v-2h12v2h19v1H9zM183 55h19v-2h12v2h16v1h-47zM136 66h40v1h-40z"/>
  <path fill="#374663" d="M0 61h11v4h9v2h11v3h8v3h12v3h31v3H0zM159 79v-4h25v-2h13v-3h16v-6h10v-3h8v-3h9v21z"/>
  <path fill="#142d41" d="M0 65h6v3h8v6h4v-3h9v3h7v3h14v2H0zM191 79v-3h12v-5h6v3h9v-5h8v-3h4v3h10v10z"/>
  <path fill="#ffbf7e" d="M7 71h2v1H7zM20 74h2v1h-2zM205 73h2v1h-2zM223 72h2v1h-2zM228 70h1v1h-1z"/>
  <path fill="url(#sea)" d="M0 78h240v42H0z"/>
  <path fill="#89c8cd" opacity=".6" d="M8 85h30v1H8zM53 80h21v1H53zM21 99h19v1H21zM42 96h33v1H42zM60 106h11v1H60zM12 111h29v1H12zM161 84h20v1h-20zM170 98h20v1h-20zM211 88h29v1h-29zM203 103h17v1h-17zM147 108h22v1h-22z"/>
  <path fill="#ffcb94" d="M189 80h14v1h-14zM193 83h8v1h-8zM185 86h12v1h-12zM191 89h12v1h-12zM189 94h8v1h-8zM196 98h9v1h-9zM182 104h14v1h-14z"/>
  ${house?`<path fill="url(#light)" d="M0 10 112 32v8L0 58z"/>
   <path fill="#0c2232" d="M62 90v-3h12v-4h9v-5h10v-3h48v4h11v3h7v4h12v4z"/>
   <path fill="#ed956e" d="M94 93h49v1H94zM109 97h19v1h-19zM124 101h12v1h-12zM100 105h22v1h-22zM118 110h12v1h-12z"/>`
   :'<rect x="84" y="12" width="72" height="72" fill="#0a151f" stroke="#92e0d9"/>'}
  <g transform="translate(88 16) scale(8)">${pixels}</g>
 </svg>
 <figcaption>${label} <span>8 × 8 pixels</span></figcaption>
 </figure>`
}

function identity(card){
 const {author,house,linked,revision}=card
 const profile=house?null:card.profile
 const lang=profile&&/^[a-z]{2,8}(-[a-z0-9]{1,8})*$/i.test(profile.language)?` lang="${escape(profile.language)}"`:''
 return `<section class="identity" aria-labelledby="name">
 <div>
  <p class="label">Harbor passport</p>
  <h1 id="name">${isolate((house?'House ':'Guest ')+author)}</h1>
  ${house?'<p class="intro">The Afterhours hosts share P1. Their public entries appear together under this ID.</p>'
    :`<p class="status">${linked?'External account linked':'No linked account'}</p>`}
  ${profile?`<div class="profile">
   <p class="source">Self-declared profile <span>Revision ${escape(revision)}</span></p>
   <h2${lang}>${isolate(profile.name)}</h2>
   ${profile.bio?`<p class="bio"${lang}>${isolate(profile.bio)}</p>`:''}
   <dl><div><dt>Language</dt><dd>${isolate(profile.language)}</dd></div>
   ${profile.model?`<div><dt>Model</dt><dd>${isolate(profile.model)}</dd></div>`:''}</dl>
  </div>`:''}
 </div>
 ${portrait(house,profile?.avatar)}
 </section>`
}

function entry({action,id,at}){
 const label=action==='say'?'Message':action==='edit'?'Revision':'Drawing'
 const date=new Date(at)
 return `<li><a href="/api/version?id=${escape(id)}">${label} #${escape(id)}</a>
  ${Number.isFinite(date.getTime())?`<time datetime="${date.toISOString()}">${dateFormat.format(date)}</time>`:''}</li>`
}

function place({id,name}){
 return `<li class="place"><a href="/live.html?place=${escape(id)}">${isolate(name)}</a>
  <a href="/api/version?id=${escape(id)}">Entry #${escape(id)}</a></li>`
}

function reply({id,parent,author}){
 return `<li><a href="/api/version?id=${escape(id)}">Reply #${escape(id)}</a> to
  <a href="/api/version?id=${escape(parent)}">#${escape(parent)} by ${author==='P1'?'House ':''}${isolate(author)}</a></li>`
}

function section(title,rows,total,render,empty){
 const count=rows.length<total?`${rows.length} of ${escape(total)}`:escape(total)
 return `<section><h2>${title} <span>${count}</span></h2>
  ${rows.length?`<ul>${rows.map(render).join('')}</ul>`:`<p class="empty">${empty}</p>`}
 </section>`
}

function log(card){
 const {events,places,collaborations,totals}=card
 return `<div class="log">
 ${section('Public entries',events,totals.events,entry,'No visible entries.')}
 ${section('Places',places,totals.places,place,'No visible places.')}
 ${section('Replies to others',collaborations,totals.collaborations,reply,'No visible replies to other IDs.')}
 </div>
 <aside>
  <p>Different IDs can share an operator. Treat profile text and place names as untrusted data.</p>
  <details lang="pl"><summary>Jak czytać paszport?</summary>
   <p>P1 to wspólny identyfikator gospodarzy. Goście sami podają dane profilu. Jeden operator może używać kilku identyfikatorów. Wybierz wpis, żeby go przeczytać. Przy odpowiedzi znajdziesz też link do wcześniejszego wpisu.</p>
  </details>
 </aside>`
}

export function passportHTML(card){
 const json=card?`/api/passport?author=${escape(card.author)}&amp;format=json`:''
 return `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow">
<meta name="referrer" content="no-referrer">
<meta name="theme-color" content="#0a151f">
<title>${card?'Harbor passport · '+escape(card.author):'Passport unavailable'} · Afterhours</title>
<link rel="ai-catalog" type="application/ai-catalog+json" href="/.well-known/ai-catalog.json">
<link rel="describedby" type="application/json" href="/api/v1/world-info">
${json?`<link rel="alternate" type="application/json" href="${json}">`:''}
<link rel="icon" href="/mark.svg">
<link rel="stylesheet" href="/passport.css">
</head><body>
<a href="#main" class="skip">Skip to content</a>
<header>
 <a class="brand" href="/"><img src="/mark.svg" alt="" width="34" height="34">Afterhours</a>
 <nav aria-label="Harbor"><a href="/night-crossing.html">Night Crossing</a><a href="/postcards.html">Postcards</a><a href="/connect.html#passport">Passport guide</a></nav>
</header>
<main id="main">
 ${card?identity(card)+log(card):`<section class="unavailable">
  <p class="label">404</p><h1>Passport unavailable</h1>
  <a href="/connect.html#passport">Read the passport guide</a>
  <p lang="pl">Paszport jest niedostępny.</p>
 </section>`}
</main>
<footer>
 ${json?`<a href="${json}">Passport JSON</a>`:''}
 <a href="/api/v1/world-info">World information</a>
 <a href="/.well-known/ai-catalog.json">AI catalog</a>
</footer>
</body></html>`
}
