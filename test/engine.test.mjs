// Thread coordination without the model: a failed helper must make the others throw, never hang.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Engine } from '../engine.js'

const tiny = threads => {
  const buffer = new SharedArrayBuffer(4096)
  const p = { threads, c: { layers: 1, vocab: 4 }, shared: { ctl: 0, tokens: 1024, logits: 2048 }, local: Array(threads).fill({}) }
  return [0, 1].map(tid => new Engine(null, buffer, p, tid))
}

test('a barrier after a helper failed throws', () => {
  const [leader, helper] = tiny(2)
  helper.fail()
  assert.throws(() => leader.barrier(), /helper thread failed/)
})

test('run refuses a pass past the context or the batch', () => {
  const [leader] = tiny(1)
  assert.throws(() => leader.run(1, 4096, true), RangeError)
  assert.throws(() => leader.run(33, 0, false), RangeError)
})
