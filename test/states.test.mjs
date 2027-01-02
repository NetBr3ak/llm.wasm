import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { use } from '../mcp.js'

const html = readFileSync(new URL('../dist/index.html', import.meta.url), 'utf8')

test('the message field has a lasting label that says what Enter does before the first download', () => {
  assert.match(html, /<label for="input" data-pl="Wiadomość">Message<span data-pl=" \(Enter pobiera model\)"> \(Enter downloads the model\)<\/span><\/label>/)
})

test('motion has a visible switch in the header', () => {
  assert.match(html, /<header>.*<label data-pl="Ruch">Motion<input type="checkbox" id="motion" checked><\/label>.*<\/header>/)
  assert.match(html, /body:has\(#motion:checked\) button:enabled:active/)
})

test('a long tool call shows the start and the end of its arguments', async t => {
  globalThis.document = { documentElement: { lang: 'en' }, createElement: () => ({ append(...nodes) { this.nodes = nodes } }) }
  t.after(() => { delete globalThis.document })
  const shown = async json => (await use([{ function: { name: 'find', arguments: json } }])).note.nodes[0].textContent
  assert.equal(await shown('{"a":1}'), 'Used find {"a":1}')
  assert.equal(await shown('a'.repeat(100) + 'b'.repeat(100)), `Used find ${'a'.repeat(60)}…${'b'.repeat(60)}`)
})
