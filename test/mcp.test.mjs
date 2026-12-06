import { test } from 'node:test'
import assert from 'node:assert/strict'
import { functions } from '../mcp.js'

test('MCP tools become OpenAI function tools', () => {
  const inputSchema = { type: 'object', properties: { repoName: { type: 'string' } }, required: ['repoName'] }
  assert.deepEqual(functions([{ name: 'read_wiki_structure', description: 'Lists the topics', inputSchema }, { name: 'ping', inputSchema: { type: 'object' } }]), [
    { type: 'function', function: { name: 'read_wiki_structure', description: 'Lists the topics', parameters: inputSchema } },
    { type: 'function', function: { name: 'ping', description: '', parameters: { type: 'object' } } },
  ])
})
