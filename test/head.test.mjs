// The two-stage LM head kernels: nibble planes of the output matrix and the approximate pass. The head
// against the full one on the real model is in minicpm5.test.mjs.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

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
