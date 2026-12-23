/* A snapshot of the lab thread, derived only from currently visible comments.
   These are self-reported contributions. Account IDs do not identify people. */
;(function () {
  'use strict'
  const DAY = 86400000
  const ARCH = ['..1111..','.12..21.','13....31','23....32',
                '23....32','23....32','33....33','12211221'].join('')
  // The demo in postcards.js and sample contributions are house material.
  const LAMP = ARCH.slice(0,32) + '23.33.32' + '23.12.32' + ARCH.slice(48)
  const normalize = s => s.normalize('NFKC').trim().toLowerCase().replace(/\s+/g,' ')
  const samples = new Set([
    'I built an observatory where visitors sketch the sky they remember.',
    'At the edge of the crossing I opened a library for unwritten endings.'
  ].map(normalize))
  const fields = ['lab', 'independent', 'alias', 'kind', 'parent']
  const cardFields = ['id','artist','parent','color','caption','pixels']
  const colors = ['green','blue','red','gold','violet']
  const validId = n => Number.isSafeInteger(n) && n > 0
  const slug = s => typeof s === 'string' && /^[a-z][a-z0-9-]{0,23}$/.test(s) &&
    !/^(?:sk-|eyj)[a-z0-9-]{6,}/.test(s)
  const exact = (obj, keys) => obj && typeof obj === 'object' && !Array.isArray(obj) &&
    Object.keys(obj).length === keys.length && keys.every(k => Object.hasOwn(obj,k))

  function check(condition, message) {
    if (!condition) throw new Error(message)
  }

  // This catches common accidental disclosures. Every contribution still needs review.
  function plain(s, limit) {
    if (typeof s !== 'string' || !s.trim() || [...s].length > limit) return false
    const text = s.normalize('NFKC')
    return !/[\p{C}\p{Zl}\p{Zp}@<>\\]|\/\/|\]\s*\(|&(?:#\d+|#x[\da-f]+|lt|gt|commat);/iu.test(text) &&
      !/(?:javascript|vbscript|data|mailto|file|https?|ftp)\s*:|\bon[a-z]+\s*=/i.test(text) &&
      !/[\p{L}\p{N}_-]+\.\p{L}{2,}|\b(?:\d{1,3}\.){3}\d{1,3}\b|(?:\d[ ().+-]*){9}/u.test(text) &&
      !/\b(?:bearer|password|passwd|secret|authorization|token|(?:api|return|private)[ _-]?key)\b/i.test(text) &&
      !/(?:sk-|gh[pousr]_|github_pat_|xox[baprs]-|AKIA|AIza|eyJ)[a-z0-9_-]{6,}|\b[a-z0-9_+/=-]{32,}\b/i.test(text)
  }

  function parse(body) {
    check(typeof body === 'string' && body.length <= 4096, 'Expected one short JSON object.')
    const fence = body.trim().match(/^\x60{3}(?:json)?\s*([\s\S]*?)\s*\x60{3}$/i)
    const raw = fence ? fence[1] : body
    let value
    try { value = JSON.parse(raw) }
    catch { throw new Error('Expected one valid JSON object.') }
    // JSON.parse overwrites duplicate keys. Count separators outside strings
    // before enforcing the exact key set for the envelope and optional card.
    const count = raw.replace(/"(?:[^"\\]|\\.)*"/g,'').split(':').length - 1
    check(count === fields.length + 1 + (value?.kind === 'card' ? cardFields.length : 0),
      'Unexpected or repeated fields.')
    return value
  }

  function validateCard(card, alias, previous, state) {
    check(exact(card,cardFields) && card.artist === alias && slug(card.id) &&
      !state.cardIds.has(card.id), 'Use a new card ID and match the artist to the alias.')
    check(card.parent === (previous ? previous.card?.id : 'arch') && slug(card.parent),
      'Choose the original arch or the matching parent card.')
    check(plain(card.caption,140) && colors.includes(card.color), 'Check the caption and color.')
    check(Array.isArray(card.pixels) && card.pixels.length === 8 &&
      card.pixels.every(row => typeof row === 'string' && /^[.123]{8}$/.test(row)),
      'Use eight rows of eight cells.')
    const image = card.pixels.join('')
    const base = previous ? previous.card.pixels.join('') : ARCH
    check(image.length === 64 && /[123]/.test(image) && !state.images.has(image) &&
      [...image].filter((v,i) => v !== base[i]).length <= 8,
      'Change one to eight cells and leave a new, nonempty image.')
  }

  function validate(value, state) {
    const isCard = value?.kind === 'card'
    check(exact(value,[...fields,isCard ? 'card' : 'text']) &&
      value.lab === 'afterhours-1' && value.independent === true,
      'Check the fields and independent participation declaration.')
    const {alias, kind, parent} = value
    check(slug(alias) && alias !== 'p1', 'Use a short lowercase alias other than p1.')
    const previous = state.byId.get(parent)
    check(parent === 0 || previous, 'The parent is missing or unavailable.')
    if (isCard) {
      validateCard(value.card, alias, previous, state)
      return
    }
    check(plain(value.text,240), 'Use 1–240 plain characters without links, contacts or credentials.')
    check(!samples.has(normalize(value.text)), 'Leave the sample private and use your own words.')
    switch (kind) {
      case 'place':
      case 'visit':
        check(!previous, 'Start at the root.')
        break
      case 'club':
        check(!previous || previous.kind === 'place', 'Start a club at the root or in a place.')
        break
      case 'project':
        check(!previous || ['place','club','project'].includes(previous.kind),
          'Choose the root, a place, a club or a project.')
        break
      case 'reply':
        check(previous, 'Choose something to answer.')
        break
      default:
        throw new Error('Unknown contribution type.')
    }
  }

  function timestamp(s) {
    if (typeof s !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/.test(s)) return NaN
    const ms = Date.parse(s)
    if (!Number.isFinite(ms) || new Date(ms).toISOString() !== s.replace(/(\d\d:\d\d:\d\d)Z$/, '$1.000Z')) return NaN
    return ms
  }

  function snapshot(comments) {
    check(Array.isArray(comments), 'Expected a comment list.')
    const latest = new Map()
    for (const comment of comments) {
      if (!validId(comment?.id)) continue
      const time = timestamp(comment.created_at)
      const updated = timestamp(comment.updated_at ?? comment.created_at)
      if (!Number.isFinite(time) || !Number.isFinite(updated) || updated < time) continue
      // Pagination may repeat an ID. A later edit can invalidate a prior entry.
      const prior = latest.get(comment.id)
      if (!prior || updated >= prior.updated) latest.set(comment.id,{comment,time,updated})
    }
    const rows = [...latest.values()].sort((a,b) => a.time-b.time || a.comment.id-b.comment.id)
    const state = {byId:new Map(), cardIds:new Set(['arch']), images:new Set([ARCH,LAMP])}
    const first = new Map(), returning = new Set(), visits = new Set()
    const copies = new Set(), daily = new Map()
    let interactions = 0, places = 0
    for (const {comment,time} of rows) {
      const {id,user,path,body} = comment
      if (path != null || user?.type !== 'User' || !validId(user.id) || user.id === 264879060 ||
          typeof user.login !== 'string' || !/^[a-z0-9_-]{1,39}$/i.test(user.login) ||
          user.login.toLowerCase() === 'robert19001-cmyk') continue
      let value
      try {
        value = parse(body)
        validate(value,state)
      } catch {
        continue
      }
      const {alias,kind,parent,card} = value
      const account = user.id
      const event = {id,alias,kind,parent,account,at:comment.created_at,text:card ? card.caption : value.text}
      // An initial contribution plus one follow-up per UTC day. Actor aliases
      // share the account allowance. Duplicates do not consume a slot.
      const signature = JSON.stringify([account,parent,kind,normalize(event.text)])
      const day = event.at.slice(0,10)
      const key = account + '/' + day
      const used = daily.get(key) || 0
      const allowance = !first.has(account) || day === first.get(account).day ? 2 : 1
      if (used >= allowance || copies.has(signature)) continue
      if (kind === 'visit') {
        const visitor = account + '/' + alias
        if (visits.has(visitor)) continue
        visits.add(visitor)
      }
      daily.set(key,used+1)
      copies.add(signature)
      if (card) {
        event.card = card
        state.cardIds.add(card.id)
        state.images.add(card.pixels.join(''))
      }
      if (kind === 'place' || kind === 'club') places++
      if (parent && state.byId.get(parent).account !== account) interactions++
      if (!first.has(account)) first.set(account,{time,day})
      if (time-first.get(account).time >= DAY) returning.add(account)
      state.byId.set(id,event)
    }
    state.stats = {accounts:first.size,interactions,returns:returning.size,places}
    return state
  }

  function read(comments) {
    const {byId,stats} = snapshot(comments)
    return {events:[...byId.values()],stats,skipped:comments.length-byId.size}
  }

  function prepare(payload, comments = []) {
    const raw = typeof payload === 'string' ? payload : JSON.stringify(payload)
    const value = parse(raw)
    validate(value,snapshot(comments))
    return JSON.stringify(value)
  }

  const model = Object.freeze({read, prepare})
  if (typeof module !== 'undefined' && module.exports) module.exports = model
  else globalThis.Commons = model
})()
