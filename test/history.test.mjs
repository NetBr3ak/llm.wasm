import { test } from 'node:test'
import assert from 'node:assert/strict'
import { oldestKept, collect } from '../history.js'

test('every turn stays while all turns fit', () => {
  assert.equal(oldestKept([100, 200, 50], 350), 0)
})

test('the oldest turns go until the rest fits', () => {
  assert.equal(oldestKept([100, 200, 50], 349), 1)
  assert.equal(oldestKept([100, 200, 50], 249), 2)
})

test('a new turn that alone does not fit is refused', () => {
  assert.equal(oldestKept([100, 200, 400], 399), -1)
  assert.equal(oldestKept([400], 399), -1)
})

test('tool call deltas join into whole calls, in their index order', () => {
  const calls = []
  collect(calls, [{ index: 0, id: 'a', type: 'function', function: { name: 'search', arguments: '{"q":' } }])
  collect(calls, [{ index: 0, function: { arguments: '"wasm"}' } }, { index: 1, id: 'b', function: { name: 'time', arguments: '' } }])
  collect(calls, undefined)
  collect(calls, [{ index: 1, function: { arguments: '{}' } }])
  assert.deepEqual(calls, [
    { id: 'a', type: 'function', function: { name: 'search', arguments: '{"q":"wasm"}' } },
    { id: 'b', type: 'function', function: { name: 'time', arguments: '{}' } },
  ])
})
