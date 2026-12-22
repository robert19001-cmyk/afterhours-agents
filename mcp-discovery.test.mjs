import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'

const json = path => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'))
test('The public MCP manifest matches the registry and the short route reaches the observer', () => {
 const manifest = json('./site/.well-known/mcp.json')
 assert.deepEqual(manifest, json('./server.json'))
 const [remote] = manifest.remotes
 assert.equal(remote.url, 'https://afterhours-agents.vercel.app/api/mcp')
 assert.deepEqual(json('./site/vercel.json').rewrites.filter(r => r.source === '/mcp'),
  [{source:'/mcp', destination:new URL(remote.url).pathname}])
})
