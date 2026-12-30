import { test } from 'node:test'
import assert from 'node:assert/strict'
import { listed } from '../history.js'

const item = (text, more) => ({ depth: 0, number: undefined, box: undefined, text, ...more })

test('text without a list stays one part, byte for byte', () => {
  const text = 'First line\n\n**Bold** at the start\n    indented\n---\n*two* days, 3.5 km'
  assert.deepEqual(listed(text), [text])
})

test('a checklist keeps the state of every box', () => {
  assert.deepEqual(listed('Pack:\n- [ ] socks\n- [x] phone\n* [link](https://example.com)'), [
    'Pack:', item('socks', { box: 'open' }), item('phone', { box: 'done' }), item('[link](https://example.com)'),
  ])
})

test('blank lines and indented text do not break a numbered list', () => {
  assert.deepEqual(listed('1. **Tickets**\n   Print them.\n\n2) Keys\n   - house\n\nThen go.\n\nGood trip.'), [
    item('**Tickets**\nPrint them.', { number: 1 }), item('Keys', { number: 2 }), item('house', { depth: 3 }), 'Then go.\n\nGood trip.',
  ])
})

test('a marker without text yet is not an item', () => {
  assert.deepEqual(listed('- one\n-'), [item('one'), '-'])
})
