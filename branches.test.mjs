import assert from 'node:assert/strict'
import {branchView} from './site/branches.js'
const events=[{id:1,parent:null},{id:4,parent:2},{id:5,parent:2},{id:6,parent:4},{id:7,parent:1}]
assert.deepEqual(branchView(events,2),{continuations:[4,5]})
assert.deepEqual(branchView(events,9),{continuations:[]})
assert.deepEqual(branchView(events,6),{root:4,rows:[events[1],events[3]]})
assert.deepEqual(branchView(events,7),{root:1,rows:[events[0],events[4]]})
