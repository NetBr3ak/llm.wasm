// Each wasm kernel against a plain JS reference on random data.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const memory = new WebAssembly.Memory({ initial: 64, maximum: 64, shared: true })
const { instance: { exports: k } } = await WebAssembly.instantiate(readFileSync(new URL('../llm.wasm', import.meta.url)), { env: { memory } })
const f32 = new Float32Array(memory.buffer), f16 = new Float16Array(memory.buffer)
const i8 = new Int8Array(memory.buffer), u8 = new Uint8Array(memory.buffer)

let top = 1024
const alloc = bytes => { const at = top; top += Math.ceil(bytes / 64) * 64; return at }
let seed = 1
const rand = () => (seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31 * 2 - 1
const fill = (at, n, scale = 1) => { for (let i = 0; i < n; i++) f32[at / 4 + i] = rand() * scale }
const fillScales = (at, n, scale) => { for (let i = 0; i < n; i++) f16[at / 2 + i] = Math.abs(rand()) * scale }
const near = (a, b, tol, what) => assert.ok(Math.abs(a - b) <= tol * Math.max(1, Math.abs(b)), `${what}: ${a} vs ${b}`)

test('quant: codes within 127, f16 scale = amax / 127', () => {
  const n = 256, x = alloc(4 * n), q = alloc(n), s = alloc(n / 16)
  fill(x, n, 3)
  f32[x / 4 + 5] = 0
  for (let i = 32; i < 64; i++) f32[x / 4 + i] = 0 // an all-zero block
  k.quant(x, n, q, s)
  for (let b = 0; b < n / 32; b++) {
    let amax = 0
    for (let i = 0; i < 32; i++) amax = Math.max(amax, Math.abs(f32[x / 4 + 32 * b + i]))
    assert.equal(f16[s / 2 + b], Math.f16round(amax / 127))
    for (let i = 0; i < 32; i++) {
      const want = amax ? Math.round(f32[x / 4 + 32 * b + i] * (127 / amax)) : 0
      assert.ok(Math.abs(i8[q + 32 * b + i] - want) <= 1 && Math.abs(i8[q + 32 * b + i]) <= 127)
    }
  }
})

test('matmul equals the exact integer block dot, scaled', () => {
  const rows = 37, cols = 384, w = alloc(rows * cols), ws = alloc(rows * cols / 16)
  const x = alloc(4 * cols), a = alloc(cols), m = alloc(cols), xs = alloc(cols / 16), out = alloc(4 * rows)
  for (let i = 0; i < rows * cols; i++) i8[w + i] = Math.round(rand() * 127)
  fillScales(ws, rows * cols / 32, 0.01)
  fill(x, cols, 5)
  k.quant_act(x, cols, a, m, xs)
  k.matmul(w, ws, rows, cols, a, m, xs, out)
  for (let r = 0; r < rows; r++) {
    let sum = 0
    for (let b = 0; b < cols / 32; b++) {
      let dot = 0
      for (let i = 32 * b; i < 32 * b + 32; i++) dot += i8[w + r * cols + i] * u8[a + i] * (i8[m + i] ? -1 : 1)
      sum += dot * f16[ws / 2 + r * cols / 32 + b] * f16[xs / 2 + b]
    }
    near(f32[out / 4 + r], sum, 1e-5, `row ${r}`)
  }
})

test('softmax with scale, any length', () => {
  for (const n of [1, 3, 4, 7, 130]) {
    const x = alloc(4 * n)
    fill(x, n, 20)
    const ref = Array.from(f32.subarray(x / 4, x / 4 + n), v => v * 0.3)
    const max = Math.max(...ref), e = ref.map(v => Math.exp(v - max)), sum = e.reduce((p, v) => p + v)
    k.softmax(x, n, 0.3)
    e.forEach((v, i) => near(f32[x / 4 + i], v / sum, 2e-6, `softmax n=${n} i=${i}`))
  }
})

test('swiglu', () => {
  const n = 64, g = alloc(4 * n), u = alloc(4 * n), out = alloc(4 * n)
  fill(g, n, 12); fill(u, n, 2)
  f32[g / 4] = -100; f32[g / 4 + 1] = 100
  k.swiglu(g, u, n, out)
  for (let i = 0; i < n; i++) {
    const x = f32[g / 4 + i]
    near(f32[out / 4 + i], x / (1 + Math.exp(-x)) * f32[u / 4 + i], 1e-6, `swiglu ${x}`)
  }
})

test('rmsnorm and rope', () => {
  const n = 128, x = alloc(4 * n), g = alloc(4 * n), out = alloc(4 * n), cs = alloc(512)
  fill(x, n, 4); fill(g, n, 2)
  for (let i = 0; i < 64; i++) { f32[cs / 4 + i] = Math.cos(i); f32[cs / 4 + 64 + i] = Math.sin(i) }
  const xs = Array.from(f32.subarray(x / 4, x / 4 + n))
  const inv = 1 / Math.sqrt(xs.reduce((p, v) => p + v * v, 0) / n + 1e-6)
  k.rmsnorm(x, g, n, 1e-6, out)
  const normed = xs.map((v, i) => v * inv * f32[g / 4 + i])
  normed.forEach((v, i) => near(f32[out / 4 + i], v, 1e-5, `rmsnorm ${i}`))
  k.rope(out, cs)
  for (let i = 0; i < 64; i++) {
    const [x0, x1, c, s] = [normed[i], normed[i + 64], Math.cos(i), Math.sin(i)]
    near(f32[out / 4 + i], x0 * c - x1 * s, 1e-5, `rope ${i}`)
    near(f32[out / 4 + 64 + i], x1 * c + x0 * s, 1e-5, `rope ${i + 64}`)
  }
})

test('f16 scale of tiny and huge blocks', () => {
  const x = alloc(4 * 64), q = alloc(64), s = alloc(4)
  for (let i = 0; i < 32; i++) { f32[x / 4 + i] = (i - 16) * 1e-7; f32[x / 4 + 32 + i] = (i - 16) * 1e3 }
  k.quant(x, 64, q, s)
  assert.equal(f16[s / 2], Math.f16round(16e-7 / 127)) // f16 subnormal
  assert.equal(f16[s / 2 + 1], Math.f16round(16e3 / 127))
})

test('wsum and dequant', () => {
  const n = 9, vq = alloc(128 * n), vs = alloc(8 * n), p = alloc(4 * n), out = alloc(512), row = alloc(512)
  for (let i = 0; i < 128 * n; i++) i8[vq + i] = Math.round(rand() * 127)
  fillScales(vs, 4 * n, 0.05); fill(p, n)
  k.wsum(vq, vs, n, p, out)
  for (let d = 0; d < 128; d++) {
    let sum = 0
    for (let t = 0; t < n; t++) sum += f32[p / 4 + t] * f16[vs / 2 + 4 * t + (d >> 5)] * i8[vq + 128 * t + d]
    near(f32[out / 4 + d], sum, 1e-5, `wsum ${d}`)
  }
  k.dequant(vq, vs, 128, row)
  for (let d = 0; d < 128; d++) near(f32[row / 4 + d], i8[vq + d] * f16[vs / 2 + (d >> 5)], 1e-6, `dequant ${d}`)
})

test('repack_q8: f16 scales kept (normal, subnormal, zero), -128 clamped', () => {
  const halves = [0x3c00, 0x0001, 0x03ff, 0x0000, 0x2e66], want = [1, 2 ** -24, 1023 * 2 ** -24, 0, 0.0999755859375]
  const src = alloc(34 * halves.length), q = alloc(32 * halves.length), s = alloc(2 * halves.length)
  halves.forEach((h, b) => {
    u8[src + 34 * b] = h & 255; u8[src + 34 * b + 1] = h >> 8
    for (let i = 0; i < 32; i++) i8[src + 34 * b + 2 + i] = i === 7 ? -128 : i - 16
  })
  k.repack_q8(src, halves.length, q, s)
  want.forEach((v, b) => {
    assert.equal(f16[s / 2 + b], v)
    for (let i = 0; i < 32; i++) assert.equal(i8[q + 32 * b + i], i === 7 ? -127 : i - 16)
  })
})

test('hadamard: equals the Sylvester matrix / sqrt(128) and undoes itself', () => {
  const x = alloc(512)
  fill(x, 128, 3)
  const v = Array.from(f32.subarray(x / 4, x / 4 + 128))
  k.hadamard(x)
  const bits = i => { let c = 0; for (; i; i &= i - 1) c++; return c } // H[r][c] = (-1)^popcount(r & c)
  for (let r = 0; r < 128; r++) {
    const want = v.reduce((sum, value, c) => sum + (bits(r & c) % 2 ? -value : value), 0) / Math.sqrt(128)
    near(f32[x / 4 + r], want, 1e-5, `hadamard ${r}`)
  }
  k.hadamard(x)
  v.forEach((value, i) => near(f32[x / 4 + i], value, 1e-5, `inverse ${i}`))
})
