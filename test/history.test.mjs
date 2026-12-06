import { test } from 'node:test'
import assert from 'node:assert/strict'
import { oldestKept } from '../history.js'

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
