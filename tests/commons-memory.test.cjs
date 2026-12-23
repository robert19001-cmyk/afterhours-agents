const assert = require('node:assert/strict')
const test = require('node:test')
const vm = require('node:vm')
const fs = require('node:fs')
const { create } = require('../site/commons-memory.js')

function storage() {
  const values = new Map()
  return {
    values,
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
    removeItem: key => values.delete(key)
  }
}
function item(id, parent = 0) {
  return { id, parent, account: 9007, text: 'Private draft', alias: 'untrusted' }
}
const initial = [item(10), item(20, 10), item(30)]
const more = initial.concat(item(19, 20), item(40, 30), item(50, 10))
const ids = items => items.map(event => event.id)

test('browser global is lazy and storage errors are non-fatal', () => {
  let accesses = 0
  const scope = vm.createContext({})
  Object.defineProperty(scope, 'localStorage', {
    get() { accesses++; throw Error('Disabled') }
  })
  vm.runInContext(fs.readFileSync(require.resolve('../site/commons-memory.js'), 'utf8'), scope)
  assert.equal(accesses, 0)
  const memory = scope.CommonsMemory
  assert.equal(memory.remember(10, initial), false)
  assert.equal(memory.list().length, 0)
  assert.equal(memory.updates(more).length, 0)
  assert.equal(memory.clear(), false)
})

test('only opt-in ID pairs persist and new nested replies wait for acknowledgement', () => {
  const store = storage()
  const memory = create(store)
  assert.deepEqual(memory.list(), [])
  assert.deepEqual(memory.updates(initial), [])
  assert.equal(memory.seen(more), false)
  assert.equal(memory.remember(40, initial), false)
  assert.equal(store.values.size, 0)
  assert.equal(memory.remember(10, initial), true)
  assert.equal([...store.values.values()][0], '[[10,[20]]]')
  const reopened = create(store)
  assert.deepEqual(reopened.list(), [10])
  assert.deepEqual(ids(reopened.history(more)), [20, 19, 50])
  assert.deepEqual(ids(reopened.updates(more)), [19, 50])
  assert.equal(reopened.remember(10, more), true)
  assert.equal(reopened.remember(20, more), true)
  assert.deepEqual(ids(reopened.updates(more)), [19, 50])
  assert.equal(reopened.seen(more), true)
  assert.deepEqual(memory.updates(more), [])
  const next = more.concat(item(52, 19))
  assert.deepEqual(ids(memory.updates(next)), [52])
  assert.equal(memory.forget(10), true)
  assert.deepEqual(ids(memory.updates(next)), [52])
  assert.equal(memory.forget(20), true)
  assert.equal(store.values.size, 0)
})

test('withdrawn replies disappear, failed data never advances memory, clear resets just this key', () => {
  const store = storage()
  const memory = create(store)
  assert.equal(memory.remember(10, initial), true)
  assert.deepEqual(memory.history([]), [])
  assert.equal(memory.seen([item(20, 30)]), false)
  assert.equal(memory.seen([item(20), item(20)]), false)
  assert.equal(memory.remember('10', more), false)
  assert.equal(memory.remember(10, [item(10, 10)]), false)
  assert.deepEqual(ids(memory.updates(more)), [19, 50])
  const key = [...store.values.keys()][0]
  store.setItem(key, '[[10,["bad"]]]')
  store.setItem('untouched', 'original')
  assert.deepEqual(memory.list(), [])
  assert.equal(memory.remember(10, initial), false)
  assert.equal(memory.clear(), true)
  assert.equal(store.values.size, 1)
  assert.equal(store.getItem('untouched'), 'original')
})
