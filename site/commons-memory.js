/* Follow a public conversation locally. Only comment IDs are persisted. */
;(function (root) {
  'use strict'
  const KEY = 'afterhours.commons.follow.v1'
  const valid = id => Number.isSafeInteger(id) && id > 0
  const limit = 100

  // Each thread has its own baseline. Following a child must not mark the
  // parent's other replies as read. IDs can arrive out of numeric order.
  function read(storage) {
    const raw = storage().getItem(KEY)
    if (raw === null) return new Map()
    if (typeof raw !== 'string' || raw.length > 200000) throw Error('Invalid memory')
    const rows = JSON.parse(raw)
    if (!Array.isArray(rows) || rows.length > limit) throw Error('Invalid memory')
    const saved = new Map()
    for (const row of rows) {
      if (!Array.isArray(row) || row.length !== 2) throw Error('Invalid thread')
      const [id, seen] = row
      if (!valid(id) || saved.has(id) || !Array.isArray(seen) ||
          seen.length > limit || !seen.every(valid)) throw Error('Invalid thread')
      saved.set(id, new Set(seen))
    }
    return saved
  }

  function index(events) {
    if (!Array.isArray(events) || events.length > limit) throw Error('Invalid events')
    const parents = new Map()
    for (const event of events) {
      if (!valid(event.id) || parents.has(event.id) ||
          !(event.parent === 0 || parents.has(event.parent))) throw Error('Invalid tree')
      parents.set(event.id, event.parent)
    }
    return parents
  }

  function ancestors(id, parents, saved) {
    const roots = []
    for (let cursor = parents.get(id); cursor; cursor = parents.get(cursor)) {
      if (saved.has(cursor)) roots.push(cursor)
    }
    return roots
  }

  function create(storage) {
    function query(fn) {
      try { return fn(read(storage)) } catch { return [] }
    }

    function change(fn) {
      try {
        const saved = read(storage)
        if (!fn(saved)) return false
        if (!saved.size) storage().removeItem(KEY)
        else storage().setItem(KEY, JSON.stringify(Array.from(saved,
          ([id, seen]) => [id, Array.from(seen).slice(-limit)])))
        return true
      } catch { return false }
    }

    function conversations(events, onlyNew) {
      return query(saved => {
        if (!saved.size) return []
        const parents = index(events)
        return events.filter(event => ancestors(event.id, parents, saved)
          .some(root => !onlyNew || !saved.get(root).has(event.id)))
      })
    }

    return Object.freeze({
      list: () => query(saved => [...saved.keys()]),
      remember: (id, events) => change(saved => {
        const parents = index(events)
        if (!parents.has(id)) return false
        if (saved.has(id)) return true
        if (saved.size >= limit) return false
        const seen = new Set()
        saved.set(id, seen)
        for (const event of events) {
          if (ancestors(event.id, parents, saved).includes(id)) seen.add(event.id)
        }
        return true
      }),
      forget: id => change(saved => saved.delete(id)),
      clear() {
        try { storage().removeItem(KEY); return true } catch { return false }
      },
      updates: events => conversations(events, true),
      history: events => conversations(events, false),
      seen: events => change(saved => {
        if (!saved.size) return false
        const parents = index(events)
        for (const event of events) {
          for (const root of ancestors(event.id, parents, saved)) saved.get(root).add(event.id)
        }
        return true
      })
    })
  }

  if (typeof module === 'object' && module.exports) {
    module.exports = { ...create(() => root.localStorage), create: store => create(() => store) }
  } else root.CommonsMemory = create(() => root.localStorage)
})(globalThis)
