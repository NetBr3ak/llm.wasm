import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const source = readFileSync(new URL('../isolate.js', import.meta.url), 'utf8')

function answer(mode, response) {
  const listeners = {}
  let sent
  new Function('addEventListener', 'skipWaiting', 'fetch', source)((name, run) => { listeners[name] = run }, () => {}, async () => response)
  listeners.fetch({ request: { mode }, respondWith: reply => { sent = reply } })
  return sent
}

test('a page load gets the two headers that threads need and keeps its own', async () => {
  const page = await answer('navigate', new Response('hello', { status: 200, headers: { 'content-type': 'text/html' } }))
  assert.equal(page.headers.get('cross-origin-opener-policy'), 'same-origin')
  assert.equal(page.headers.get('cross-origin-embedder-policy'), 'require-corp')
  assert.equal(page.headers.get('content-type'), 'text/html')
  assert.equal(await page.text(), 'hello')
})

test('a redirect passes unchanged', async () => {
  const redirect = { type: 'opaqueredirect', status: 0, headers: new Headers() }
  assert.equal(await answer('navigate', redirect), redirect)
})

test('the engine and the model files are left alone', () => {
  assert.equal(answer('cors', new Response('')), undefined)
})
