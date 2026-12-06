// The two-stage LM head: nibble planes of the tied embedding, the approximate pass, and exact rescoring.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createReadStream, readFileSync } from 'node:fs'
import { openEngine } from './node-engine.mjs'
import { MODEL } from './model-path.mjs'
import { readHeader, BATCH, LOGITS } from '../engine.js'

const memory = new WebAssembly.Memory({ initial: 16, maximum: 16, shared: true })
const { instance: { exports: k } } = await WebAssembly.instantiate(readFileSync(new URL('../llm.wasm', import.meta.url)), { env: { memory } })
const f32 = new Float32Array(memory.buffer), f16 = new Float16Array(memory.buffer)
const i8 = new Int8Array(memory.buffer), u8 = new Uint8Array(memory.buffer)
let top = 1024
const alloc = bytes => { const at = top; top += Math.ceil(bytes / 64) * 64; return at }
let seed = 7
const rand = () => (seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31 * 2 - 1

// GGUF Q8_0 blocks with random scales and every code from -128 to 127.
const ggufBlocks = blocks => {
  const src = alloc(34 * blocks)
  for (let b = 0; b < blocks; b++) {
    f16[(src + 34 * b) / 2] = Math.abs(rand()) / 100 // 34 * b is even, so the scale is aligned
    for (let i = 0; i < 32; i++) i8[src + 34 * b + 2 + i] = (b * 32 + i) % 256 - 128
  }
  return src
}

test('repack_split and join give back the codes and scales of repack_q8', () => {
  const blocks = 16, src = ggufBlocks(blocks)
  const q = alloc(32 * blocks), s = alloc(2 * blocks), hi = alloc(16 * blocks), lo = alloc(16 * blocks), s2 = alloc(2 * blocks), back = alloc(32 * blocks)
  k.repack_q8(src, blocks, q, s)
  k.repack_split(src, blocks, hi, lo, s2)
  k.join(hi, lo, 32 * blocks, back)
  assert.deepEqual(i8.slice(back, back + 32 * blocks), i8.slice(q, q + 32 * blocks))
  assert.deepEqual(u8.slice(s2, s2 + 2 * blocks), u8.slice(s, s + 2 * blocks))
})

test('matmul_hi equals the nibble-centre dot product, scaled', () => {
  const rows = 3, cols = 256, blocks = rows * cols / 32, src = ggufBlocks(blocks)
  const q = alloc(rows * cols), s = alloc(2 * blocks), hi = alloc(rows * cols / 2), lo = alloc(rows * cols / 2)
  k.repack_q8(src, blocks, q, s)
  k.repack_split(src, blocks, hi, lo, s)
  const x = alloc(4 * cols), xq = alloc(cols), xs = alloc(cols / 16), sums = alloc(cols / 8), out = alloc(4 * rows)
  for (let i = 0; i < cols; i++) f32[x / 4 + i] = rand()
  k.quant(x, cols, xq, xs)
  k.matmul_hi(hi, s, rows, cols, xq, xs, sums, out)
  for (let r = 0; r < rows; r++) {
    let want = 0
    for (let b = 0; b < cols / 32; b++) {
      let dot = 0
      for (let i = 0; i < 32; i++) {
        const at = b * 32 + i, centre = 16 * ((i8[q + r * cols + at] + 128) >> 4) - 120.5
        dot += centre * i8[xq + at]
      }
      want += dot * f16[s / 2 + r * cols / 32 + b] * f16[xs / 2 + b]
    }
    assert.ok(Math.abs(f32[out / 4 + r] - want) <= 1e-5 * Math.max(1, Math.abs(want)), `row ${r}: ${f32[out / 4 + r]} vs ${want}`)
  }
})

// Greedy decoding with both heads at every step: the TOP candidates must hold the exact top 20 (what
// the sampler draws from), and every rescored logit must equal the full head's bit for bit. The bound is
// the worker's (the first padding row, 151669), so the last 128-row chunk is partial; it holds the end
// tokens, and the chat prompt makes the model end its answer, so that chunk is exercised.
test('the TOP head keeps the exact top 20, with the bits of the full head', async () => {
  const chunks = createReadStream(MODEL, { highWaterMark: 1 << 20 })[Symbol.asyncIterator]()
  const vocab = (await readHeader(chunks)).gguf.meta['tokenizer.ggml.token_type'].indexOf(5)
  await chunks.return()
  assert.notEqual(vocab % 128, 0)
  const { engine, tokenizer, close } = await openEngine(3)
  try {
    const ids = tokenizer.encode('<|im_start|>user\nAnswer with one word: is the sea salty?<|im_end|>\n<|im_start|>assistant\n<think>\n\n</think>\n\n')
    let pos = ids.length - 1, partialChunk = false
    for (let i = 0; i < pos; i += BATCH) {
      engine.tokens.set(ids.slice(i, Math.min(i + BATCH, pos)))
      engine.run(Math.min(BATCH, pos - i), i, LOGITS.NONE)
    }
    engine.tokens[0] = ids[pos]
    for (let step = 0; step < 24; step++, pos++) {
      engine.run(1, pos, LOGITS.TOP)
      const top = engine.top(vocab), candidates = new Map(Array.from(top.ids, (id, j) => [id, top.logits[j]]))
      engine.run(1, pos, LOGITS.ALL)
      const full = engine.logits.subarray(0, vocab), best = Array.from(full.keys()).sort((x, y) => full[y] - full[x]).slice(0, 20)
      for (const id of best) assert.ok(candidates.has(id), `step ${step}: exact top-20 token ${id} not among the candidates`)
      for (const [id, logit] of candidates) assert.equal(logit, full[id])
      partialChunk ||= best.some(id => id >= vocab - vocab % 128)
      engine.tokens[0] = best[0]
    }
    assert.ok(partialChunk, 'no exact top-20 token came from the last, partial chunk')
  } finally { close() }
})
