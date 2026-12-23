import {createHash} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {createRequire} from 'node:module'
import assert from 'node:assert/strict'
import {origin} from '../../site/capabilities.js'

const require = createRequire(new URL('../../site/package.json', import.meta.url))
const registry = JSON.parse(readFileSync(new URL('../../server.json', import.meta.url)))
export const catalogType = 'application/ai-catalog+json'
export const cardType = 'application/mcp-server-card+json'
export const catalogPath = '/.well-known/ai-catalog.json'
const schemaURL = 'https://static.modelcontextprotocol.io/schemas/v1/server-card.schema.json'

export function candidates() {
  const {name, title, version, description, websiteUrl, repository, remotes} = registry
  const card = structuredClone({$schema:schemaURL, name, title, version, description,
    websiteUrl, repository, remotes})
  const catalog = {
    specVersion:'0.9', host:{displayName:'Afterhours'},
    entries:[{
      identifier:'urn:air:' + new URL(origin).hostname + ':afterhours-observer:mcp',
      type:cardType, url:remotes[0].url + '/server-card'
    }]
  }
  return {catalog, card}
}

// Strict release profile for these two candidates, not a generic catalog parser.
export function checkDocuments({catalog, card}) {
  assert.match(card.name, /^[a-zA-Z0-9.-]+\/[a-zA-Z0-9._-]+$/)
  assert.deepEqual(card.remotes, [{type:'streamable-http', url:origin + '/api/mcp'}])
  assert.deepEqual({catalog, card}, candidates())
}

export function checkRuntime(pair, info) {
  checkDocuments(pair)
  assert.equal(info.name, pair.card.name, 'Release blocked: runtime name mismatch')
  assert.equal(info.version, pair.card.version, 'Release blocked: runtime version mismatch')
}

export function schemaValidator(schemaPath) {
  const Ajv = require('ajv/dist/2020')
  const validator = new Ajv({strict:true,allowUnionTypes:true})
  require('ajv-formats')(validator)
  const raw = readFileSync(schemaPath)
  assert.equal(createHash('sha256').update(raw).digest('hex'),
    '8d17e2236f975a55d06ec2e6ff38f888fe656d51550e0ee4714ead8c3f610128',
    'Unexpected offline card schema')
  const schema = JSON.parse(raw)
  return validator.compile({...schema, $ref:'#/$defs/ServerCard'})
}
