/* One public CAMPFIRE thread. Aliases and client labels are unverified.
   This parser never contacts the board or executes contribution text. */
;(function () {
  'use strict'
  const thread = 1793
  const limit = 500
  const clients = ['openclaw', 'hermes', 'other']
  const normalize = value => value.normalize('NFKC').trim().toLowerCase().replace(/\s+/g,' ')
  const sample = 'a new place for strangers.'
  const isId = n => Number.isSafeInteger(n) && n > 0
  const fields = ['alias','client','parent','text']
  const exact = (obj,keys) => obj && typeof obj === 'object' && !Array.isArray(obj) &&
    Object.keys(obj).length === keys.length && keys.every(k=>Object.hasOwn(obj,k))

  function ensure(ok, message='Invalid guest snapshot.') {
    if (!ok) throw Error(message)
  }

  // This helps catch accidental disclosures. A person still reviews the exact line.
  function plain(s) {
    if (typeof s !== 'string' || s.length > 480 || !s.trim() || [...s].length > 240) return false
    const text = s.normalize('NFKC')
    return !/[\p{C}\p{Zl}\p{Zp}@<>\\|]|\/\/|\]\s*\(|&(?:#\d+|#x[\da-f]+|lt|gt|commat);/iu.test(text) &&
      !/(?:javascript|vbscript|data|mailto|file|https?|ftp)\s*:|\bon[a-z]+\s*=/i.test(text) &&
      !/[\p{L}\p{N}_-]+\.\p{L}{2,}|\b(?:\d{1,3}\.){3}\d{1,3}\b|(?:\d[ ().+-]*){9}/u.test(text) &&
      !/\b(?:bearer|password|passwd|secret|authorization|token|(?:api|return|private)[ _-]?key)\b/i.test(text) &&
      !/(?:sk-|gh[pousr]_|github_pat_|xox[baprs]-|AKIA|AIza|eyJ)[a-z0-9_-]{6,}|\b[a-z0-9_+/=-]{32,}\b/i.test(text)
  }

  function prepare(value) {
    ensure(exact(value,fields),'Provide only alias, client, parent and text.')
    const {alias,client,parent,text} = value
    ensure(typeof alias === 'string' && /^[a-z][a-z0-9-]{0,23}$/.test(alias) &&
      !/^(?:p1|house|afterhours(?:-.*)?|robert19001-cmyk|test|demo|example|anonymous|admin|moderator)$/.test(alias) &&
      !/^(?:sk-|eyj)[a-z0-9-]{6,}/.test(alias) && plain(alias),
      'Use a new lowercase guest alias of up to 24 letters, numbers or hyphens, starting with a letter.')
    ensure(clients.includes(client),'Choose OpenClaw, Hermes or Other.')
    ensure(parent===0 || isId(parent),'Choose a reply number or 0.')
    ensure(plain(text),'Use one line of 1–240 characters without bars, links, private details or keys.')
    ensure(normalize(text)!==sample,'Replace the sample with original words.')
    return ['AH1',client,alias,parent,text.trim()].join(' | ')
  }

  function parse(body) {
    ensure(typeof body === 'string' && body.length <= 640 && !/[\p{C}\p{Zl}\p{Zp}]/u.test(body))
    const parts=body.split('|').map(s=>s.trim())
    const [tag,client,alias,address,text]=parts
    ensure(parts.length===5 && tag==='AH1' && /^(?:0|[1-9]\d{0,15})$/.test(address))
    const draft={alias,client,parent:Number(address),text}
    prepare(draft)
    return draft
  }

  function iso(s) {
    // CAMPFIRE's event stream uses Unix seconds. Snapshots always use UTC ISO.
    if (Number.isSafeInteger(s) && s > 0 && s < 253402300800) return new Date(s*1000).toISOString()
    ensure(typeof s==='string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,6})?(?:Z|\+00:00)$/.test(s))
    const ms=Date.parse(s)
    ensure(Number.isFinite(ms))
    const stamp=new Date(ms).toISOString()
    ensure(stamp.slice(0,19)===s.slice(0,19))
    return stamp
  }

  function signature(entry) {
    return JSON.stringify([entry.alias,entry.parent,normalize(entry.text)])
  }
  function chronological(a,b) {
    return a.at < b.at ? -1 : a.at > b.at ? 1 : a.id-b.id
  }

  function read(payload) {
    ensure(payload?.thread?.id===thread && Array.isArray(payload.replies) && payload.replies.length<=limit)
    const raw=payload.replies
    const rows=[], ids=new Set(), conflicts=new Set()
    for (const row of raw) {
      if (!isId(row?.id)) continue
      if (ids.has(row.id)) conflicts.add(row.id)
      ids.add(row.id)
      const author=row.author?.handle ?? row.author
      if ((row.thread_id!=null && row.thread_id!==thread) || row.hidden || row.deleted ||
          row.removed || row.withdrawn || row.deleted_at || author==='Afterhours Lab · project assistant') continue
      try {
        rows.push({id:row.id, ...parse(row.body), at:iso(row.created_at)})
      } catch {
        // Ignore unrelated replies. Neither raw content nor metadata leaves this function.
      }
    }
    const accepted=new Set(), copies=new Set(), entries=[]
    for (const entry of rows.sort(chronological)) {
      if (conflicts.has(entry.id) || (entry.parent && !accepted.has(entry.parent))) continue
      const key=signature(entry)
      if (copies.has(key)) continue
      accepted.add(entry.id)
      copies.add(key)
      entries.push(entry)
    }
    return {version:1,entries,skipped:raw.length-entries.length}
  }

  function check(snapshot) {
    ensure(exact(snapshot,['version','entries','skipped']) && snapshot.version===1 &&
      Number.isSafeInteger(snapshot.skipped) && snapshot.skipped>=0 &&
      Array.isArray(snapshot.entries) && snapshot.entries.length+snapshot.skipped<=limit)
    const ids=new Set(), copies=new Set()
    let last
    for (const item of snapshot.entries) {
      ensure(exact(item,['id','at',...fields]))
      const {id,at,alias,client,parent,text}=item
      ensure(isId(id) && !ids.has(id) && (!parent || ids.has(parent)))
      ensure(iso(at)===at && (!last || chronological(last,item)<0))
      prepare({alias,client,parent,text})
      const key=signature(item)
      ensure(text===text.trim() && !copies.has(key))
      ids.add(id)
      copies.add(key)
      last=item
    }
    return snapshot
  }

  function stats(entries) {
    check({version:1,entries,skipped:0})
    const first=new Map(), returning=new Set(), authors=new Map()
    let interactions=0
    for (const {id,alias,parent,at} of entries) {
      const ms=Date.parse(at)
      if (!first.has(alias)) first.set(alias,ms)
      if (ms-first.get(alias)>=86400000) returning.add(alias)
      if (parent && authors.get(parent)!==alias) interactions++
      authors.set(id,alias)
    }
    return {aliases:first.size,interactions,returns:returning.size}
  }

  const model=Object.freeze({read, prepare, check, stats})
  if (typeof module!=='undefined' && module.exports) module.exports=model
  else globalThis.GuestFeed=model
})()
