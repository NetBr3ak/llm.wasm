// End to end on the real model: greedy text against llama.cpp, and exactness across threads and batching.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { openEngine } from './node-engine.mjs'
import { sample, BATCH } from '../engine.js'

// llama-simple -m Qwen3-0.6B-Q8_0.gguf -n 24 -ngl 0 "<prompt>" (llama.cpp, Homebrew, 2026-12-05, CPU)
const LLAMA_CPP = {
  'The capital of France is': ' Paris. The capital of Italy is Rome. The capital of Spain is Madrid.',
  'def fibonacci(n):': '\n    if n == 0:\n        return 0\n    elif n == 1:\n        return 1',
  'Kraków jest': ' w południu, a w południu nie ma zimy.',
}

const prefill = (engine, ids, pos = 0) => {
  for (let i = 0; i < ids.length; i += BATCH) {
    const chunk = ids.slice(i, i + BATCH)
    engine.tokens.set(chunk)
    engine.run(chunk.length, pos + i, i + BATCH >= ids.length)
  }
}

// Teacher forcing: we read the continuation llama.cpp generated and check that each of its tokens is our
// argmax or a near tie. Free-running greedy would turn one near tie into a different text. TIE: the
// int8 KV cache moves logits by up to 0.195 here (measured 2026-12-05); the unrotated int8 K of
// before moved them by 2.03.
const TIE = 0.25

test('llama.cpp greedy tokens are our argmax or a near tie', async () => {
  const { engine, tokenizer, close } = await openEngine(1)
  for (const [prompt, text] of Object.entries(LLAMA_CPP)) {
    const ids = tokenizer.encode(prompt), next = tokenizer.encode(text)
    prefill(engine, ids)
    next.forEach((id, i) => {
      const best = sample(engine.logits, engine.logits.length, { temperature: 0 })
      const gap = engine.logits[best] - engine.logits[id]
      assert.ok(gap <= TIE, `${prompt} step ${i}: llama.cpp ${id}, ours ${best}, gap ${gap}`)
      engine.tokens[0] = id
      engine.run(1, ids.length + i, true)
    })
  }
  close()
})

test('logits are bit-identical for 1 and 3 threads, and for batched and one-by-one prefill', async () => {
  const ids = Array.from({ length: 40 }, (_, i) => 1000 + 37 * i)
  const one = await openEngine(1)
  prefill(one.engine, ids)
  const batched = one.engine.logits.slice()
  ids.forEach((id, pos) => { one.engine.tokens[0] = id; one.engine.run(1, pos, pos === ids.length - 1) })
  assert.deepEqual(one.engine.logits.slice(), batched)
  one.close()

  const three = await openEngine(3)
  prefill(three.engine, ids)
  assert.deepEqual(three.engine.logits.slice(), batched)
  three.close()
})
