import { test } from 'node:test'
import assert from 'node:assert/strict'
import { repeats } from '../engine.js'

test('a token that would extend an earlier run of 3 loses 0.8 * 1.75', () => {
  const loss = repeats([5, 6, 7, 8, -1, 5, 6, 7])
  assert.deepEqual(Object.keys(loss), ['8'])
  assert.equal(loss[8], 0.8 * 1.75)
})

test('a repeat of one token is free, and the longest run sets the loss', () => {
  assert.deepEqual(repeats([5, 9, -1, 5]), [])
  assert.equal(repeats([6, 7, 9, -1, 5, 6, 7, 9, -1, 8, 5, 6, 7])[9], 0.8 * 1.75)
})

test('a run may cross the end of an answer', () => {
  const loss = repeats([1, 2, 9, -1, 4, 9, -1])
  assert.deepEqual(Object.keys(loss), ['4'])
  assert.equal(loss[4], 0.8)
})
