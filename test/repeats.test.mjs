// The repeat penalty (DRY) without the model: which token loses how much of its logit.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { repeats } from '../engine.js'

test('a token that would extend an earlier run of 3 loses 0.8 * 1.75', () => {
  // An earlier answer 5 6 7 8, then this one so far: 5 6 7. Writing 8 next would repeat 4 tokens.
  const loss = repeats([5, 6, 7, 8, -1, 5, 6, 7])
  assert.deepEqual(Object.keys(loss), ['8'])
  assert.equal(loss[8], 0.8 * 1.75)
})

test('a repeat of one token is free, and the longest run sets the loss', () => {
  assert.deepEqual(repeats([5, 9, -1, 5]), [])
  // Answers 6 7 9 and 5 6 7 9, then this one so far: 8 5 6 7. Writing 9 next repeats 6 7 9 (a run of 2 before
  // it) and 5 6 7 9 (a run of 3, the larger loss).
  assert.equal(repeats([6, 7, 9, -1, 5, 6, 7, 9, -1, 8, 5, 6, 7])[9], 0.8 * 1.75)
})

test('a run may cross the end of an answer', () => {
  // Answers 1 2 9 and 4 9, then this one, still empty. Answer 2 opened with 4 after an answer that ended in 9, and
  // this one follows an answer that ended in 9 too: opening with 4 would repeat 9 -1 4, a run of 2 before it.
  const loss = repeats([1, 2, 9, -1, 4, 9, -1])
  assert.deepEqual(Object.keys(loss), ['4'])
  assert.equal(loss[4], 0.8)
})
