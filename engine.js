// MiniCPM5 (GGUF arch llama) forward pass over the wasm kernels. Every thread runs the same code on one shared memory
// (SPMD): matrix rows and attention heads are handed out in chunks through atomic counters, and
// the threads meet at a barrier between dependent steps (6 per layer).
import { parseGGUF, Q8_0, F32 } from './gguf.js'

export const BATCH = 32 // prompt tokens per forward pass
export const CTX = 4096 // context window, in tokens
const STAGE = 1 << 20 // staging bytes for repacking downloaded Q8_0 blocks
const SPIN = 4000 // polls at a barrier before the thread sleeps
const ROWS = 32 // matrix rows per work chunk (a multiple of 32: one FFN chunk is one Q8 block of output)
const HEAD_ROWS = 128 // LM-head rows per work chunk
// Candidate rows the approximate head passes to the exact one. The exact top 50 (the sampler's top-k) ranked
// at most 268th by the approximate head over 1,000 positions of MiniCPM5 (bench/head.mjs --top 50,
// 2026-12-06). 512 leaves a margin for 0.5 ms more per token than 128 (70 tokens/s, 4 threads).
const TOP = 512
const CTL_GEN = 0, CTL_COUNT = 1, CTL_CMD = 2, CTL_T = 3, CTL_POS = 4, CTL_LOGITS = 5, CTL_FAILED = 6, CTL_COUNTERS = 8
const MAX_HEADER = 64 << 20 // MiniCPM5 1B needs 5.14 MB; more means a broken file
// What a pass computes for its last token: nothing, every logit exactly, or TOP candidates (see top()).
export const LOGITS = { NONE: 0, ALL: 1, TOP: 2 }

export function config(meta) {
  const arch = meta['general.architecture'], key = name => meta[`${arch}.${name}`]
  if (arch !== 'llama') throw new Error(`architecture ${arch} is not supported, llama (MiniCPM5) is`)
  const c = {
    dim: key('embedding_length'), hidden: key('feed_forward_length'), layers: key('block_count'),
    heads: key('attention.head_count'), kvHeads: key('attention.head_count_kv'), headDim: key('attention.key_length'),
    eps: key('attention.layer_norm_rms_epsilon'), theta: key('rope.freq_base'), vocab: meta['tokenizer.ggml.tokens'].length,
  }
  if (c.headDim !== 128) throw new Error(`the kernels need heads of 128 values, not ${c.headDim}`)
  if (c.vocab % HEAD_ROWS) throw new Error(`the vocabulary (${c.vocab}) is not a multiple of ${HEAD_ROWS}`)
  c.qRows = c.heads * c.headDim // rows of q, then of q, k and v together (the fused qkv matrix)
  c.qkvRows = c.qRows + 2 * c.kvHeads * c.headDim
  return c
}

// Byte offsets of every buffer in the shared memory, and where each GGUF tensor lands.
export function plan(gguf, threads) {
  const c = config(gguf.meta)
  let top = 64
  const alloc = bytes => { const at = top; top += Math.ceil(bytes / 64) * 64; return at }
  const f32 = n => alloc(4 * n)
  const q8 = (rows, cols) => ({ rows, cols, q: alloc(rows * cols), s: alloc(rows * cols / 16) })
  const act = (rows, cols) => ({ a: alloc(rows * cols), m: alloc(rows * cols), s: alloc(rows * cols / 16) })
  const { qRows } = c, kvRows = c.kvHeads * c.headDim

  const layers = Array.from({ length: c.layers }, (_, l) => ({
    kvSlot: l * c.kvHeads, attnNorm: f32(c.dim), ffnNorm: f32(c.dim),
    qkv: q8(qRows + 2 * kvRows, c.dim), o: q8(c.dim, qRows),
    gate: q8(c.hidden, c.dim), up: q8(c.hidden, c.dim), down: q8(c.dim, c.hidden),
  }))
  // The output matrix (LM head) in two nibble planes (repack_split in llm.wat): the high plane alone is the
  // approximate head. The embedding is a separate Q8 matrix (the head is untied).
  const output = { rows: c.vocab, cols: c.dim, hi: alloc(c.vocab * c.dim / 2), lo: alloc(c.vocab * c.dim / 2), s: alloc(c.vocab * c.dim / 16) }
  const embed = q8(c.vocab, c.dim), outNorm = f32(c.dim)

  const vec = (at, n) => ({ q: at, rows: 1, cols: n }) // an F32 tensor
  const slice = (m, row, rows) => ({ q: m.q + row * m.cols, s: m.s + row * m.cols / 16, rows, cols: m.cols })
  const dest = { 'token_embd.weight': embed, 'output_norm.weight': vec(outNorm, c.dim), 'output.weight': output }
  layers.forEach((w, l) => Object.assign(dest, {
    [`blk.${l}.attn_norm.weight`]: vec(w.attnNorm, c.dim), [`blk.${l}.ffn_norm.weight`]: vec(w.ffnNorm, c.dim),
    [`blk.${l}.attn_q.weight`]: slice(w.qkv, 0, qRows), [`blk.${l}.attn_k.weight`]: slice(w.qkv, qRows, kvRows),
    [`blk.${l}.attn_v.weight`]: slice(w.qkv, qRows + kvRows, kvRows), [`blk.${l}.attn_output.weight`]: w.o,
    [`blk.${l}.ffn_gate.weight`]: w.gate, [`blk.${l}.ffn_up.weight`]: w.up, [`blk.${l}.ffn_down.weight`]: w.down,
  }))
  for (const [name, t] of Object.entries(gguf.tensors)) {
    const d = dest[name]
    if (!d) throw new Error(`unexpected tensor ${name}`)
    const [cols, rows = 1] = t.dims
    if (cols !== d.cols || rows !== d.rows) throw new Error(`${name}: shape ${t.dims} differs from the config`)
    if (t.type !== (d.s === undefined ? F32 : Q8_0)) throw new Error(`${name}: Q8_0 weights and F32 norms expected`)
  }

  // KV cache: per layer and KV head, CTX rows of 128 int8 codes plus 4 block scales.
  const slots = c.layers * c.kvHeads * CTX
  const kv = { kq: alloc(slots * c.headDim), ks: alloc(slots * c.headDim / 16), vq: alloc(slots * c.headDim), vs: alloc(slots * c.headDim / 16) }
  const rope = f32(CTX * c.headDim) // per position: 64 cosines, then 64 sines
  const shared = {
    h: f32(BATCH * c.dim), qkv: f32(BATCH * (qRows + 2 * kvRows)), att: act(BATCH, qRows), ffn: act(BATCH, c.hidden),
    logits: f32(c.vocab), maxima: f32(c.vocab / HEAD_ROWS), top: f32(TOP), tokens: alloc(4 * BATCH), ctl: alloc(4 * (CTL_COUNTERS + 2 + 6 * c.layers)), stage: alloc(STAGE + 34),
  }
  const local = Array.from({ length: threads }, () => ({
    x: act(BATCH, c.dim), norm: f32(c.dim), tmp: f32(Math.max(ROWS, HEAD_ROWS)), gate: f32(ROWS), up: f32(ROWS),
    q: act(1, c.headDim), scores: f32(CTX), head: f32(c.headDim), rows: alloc(HEAD_ROWS * c.dim),
    signed: { q: alloc(c.dim), s: alloc(c.dim / 16), sums: alloc(c.dim / 8) }, // the input of matmul_hi
  }))
  return { c, layers, embed, output, outNorm, dest, kv, rope, shared, local, threads, pages: Math.ceil(top / 65536) }
}

// Reads the GGUF header from a stream of byte chunks; returns it with the bytes already read.
export async function readHeader(chunks) {
  const parts = []
  let length = 0, next = 1 << 20
  for (;;) {
    const { value, done } = await chunks.next()
    if (done) throw new Error('the file ends inside the GGUF header')
    parts.push(value)
    length += value.length
    if (length < next) continue
    const head = new Uint8Array(length)
    parts.reduce((at, p) => (head.set(p, at), at + p.length), 0)
    // parseGGUF throws RangeError when the header runs past the bytes it got: read more and retry.
    try { return { gguf: parseGGUF(head), head } } catch (e) { if (!(e instanceof RangeError) || length > MAX_HEADER) throw e }
    parts.splice(0, parts.length, head)
    next *= 2
  }
}

// Streams tensor bytes into place: F32 copied, Q8_0 repacked into codes and f16 scales.
export async function loadWeights({ gguf, head }, chunks, p, k, buffer, onProgress) {
  const u8 = new Uint8Array(buffer)
  const order = Object.entries(gguf.tensors)
    .map(([name, t]) => {
      const d = p.dest[name], n = d.rows * d.cols
      return { ...t, d, start: gguf.dataOffset + t.offset, bytes: t.type === F32 ? 4 * n : n / 32 * 34, blocks: 0 }
    })
    .sort((a, b) => a.start - b.start)
  if (order.length !== Object.keys(p.dest).length) throw new Error('the file lacks some of the model weights')
  const stage = p.shared.stage
  let ti = 0, staged = 0, at = 0

  const consume = chunk => {
    for (let i = 0; i < chunk.length && ti < order.length;) {
      const t = order[ti], pos = at + i
      if (pos < t.start) { i += Math.min(t.start - pos, chunk.length - i); continue } // alignment padding
      const n = Math.min(t.start + t.bytes - pos, chunk.length - i)
      if (t.type === F32) u8.set(chunk.subarray(i, i + n), t.d.q + pos - t.start)
      else for (let j = i; j < i + n;) {
        const take = Math.min(STAGE - staged, i + n - j)
        u8.set(chunk.subarray(j, j + take), stage + staged)
        staged += take
        j += take
        const blocks = Math.floor(staged / 34)
        if (t.d.hi === undefined) k.repack_q8(stage, blocks, t.d.q + 32 * t.blocks, t.d.s + 2 * t.blocks)
        else k.repack_split(stage, blocks, t.d.hi + 16 * t.blocks, t.d.lo + 16 * t.blocks, t.d.s + 2 * t.blocks)
        t.blocks += blocks
        u8.copyWithin(stage, stage + 34 * blocks, stage + staged)
        staged -= 34 * blocks
      }
      i += n
      if (pos + n === t.start + t.bytes) ti++
    }
    at += chunk.length
    onProgress(at)
  }
  consume(head)
  for await (const chunk of chunks) consume(chunk)
  if (ti < order.length) throw new Error('the download ended before the last tensor')
  unpairRope(p, u8)
}

// Each q and k head of a llama GGUF holds its rows in the order 0, 64, 1, 65, ... of the original model:
// llama.cpp reorders them on conversion, for its rope of adjacent pairs. The rope kernel rotates value i with
// i + 64, so put them back to 0, 1, 2, ... The same order on q and k leaves every dot product q.k as it was.
function unpairRope({ c, layers }, u8) {
  const hd = c.headDim, rowCodes = c.dim, rowScales = c.dim / 16
  const codes = new Uint8Array(hd * rowCodes), scales = new Uint8Array(hd * rowScales)
  for (const { qkv } of layers) for (let h = 0; h < c.heads + c.kvHeads; h++) { // q heads, then k heads
    const q = qkv.q + h * hd * rowCodes, s = qkv.s + h * hd * rowScales
    codes.set(u8.subarray(q, q + hd * rowCodes))
    scales.set(u8.subarray(s, s + hd * rowScales))
    for (let r = 0; r < hd; r++) {
      const from = r < hd / 2 ? 2 * r : 2 * r - hd + 1
      u8.set(codes.subarray(from * rowCodes, (from + 1) * rowCodes), q + r * rowCodes)
      u8.set(scales.subarray(from * rowScales, (from + 1) * rowScales), s + r * rowScales)
    }
  }
}

// RoPE table: angle = pos * theta^(-2i/128), computed in double precision.
export function fillRope(p, buffer) {
  const f = new Float32Array(buffer, p.rope, CTX * 128), half = 64
  for (let pos = 0; pos < CTX; pos++) for (let i = 0; i < half; i++) {
    const angle = pos * p.c.theta ** (-2 * i / 128)
    f[pos * 128 + i] = Math.cos(angle)
    f[pos * 128 + half + i] = Math.sin(angle)
  }
}

export class Engine {
  constructor(k, buffer, p, tid) {
    Object.assign(this, { k, p, tid, threads: p.threads, local: p.local[tid] })
    this.ctl = new Int32Array(buffer, p.shared.ctl, CTL_COUNTERS + 2 + 6 * p.c.layers)
    this.tokens = new Int32Array(buffer, p.shared.tokens, BATCH)
    this.logits = new Float32Array(buffer, p.shared.logits, p.c.vocab)
    this.maxima = new Float32Array(buffer, p.shared.maxima, p.c.vocab / HEAD_ROWS)
    this.chunks = new Best(TOP)
    this.rows = new Best(TOP)
  }

  // A failed helper (see fail) wakes the barrier and makes every waiting thread throw instead of hang.
  barrier() {
    if (this.threads === 1) return
    const ctl = this.ctl, gen = Atomics.load(ctl, CTL_GEN)
    if (Atomics.load(ctl, CTL_FAILED)) throw new Error('a helper thread failed')
    if (Atomics.add(ctl, CTL_COUNT, 1) === this.threads - 1) {
      Atomics.store(ctl, CTL_COUNT, 0)
      Atomics.add(ctl, CTL_GEN, 1)
      Atomics.notify(ctl, CTL_GEN)
      return
    }
    for (let spin = 0; Atomics.load(ctl, CTL_GEN) === gen;) if (++spin > SPIN) Atomics.wait(ctl, CTL_GEN, gen)
    if (Atomics.load(ctl, CTL_FAILED)) throw new Error('a helper thread failed')
  }

  fail() {
    Atomics.store(this.ctl, CTL_FAILED, 1)
    Atomics.add(this.ctl, CTL_GEN, 1)
    Atomics.notify(this.ctl, CTL_GEN)
  }

  // Chunks 0..count-1 go to whichever thread asks first: fast cores take more.
  parallel(count, work) {
    const at = CTL_COUNTERS + this.op++
    for (let i; (i = Atomics.add(this.ctl, at, 1)) < count;) work(i)
    this.barrier()
  }

  // Thread 0 starts a pass; the other threads run the same pass from serve().
  // logits: a LOGITS value; false and true mean NONE and ALL.
  run(T, pos, logits) {
    if (T < 1 || T > BATCH || pos + T > CTX) throw new RangeError(`a pass of ${T} tokens at ${pos} does not fit`)
    const ctl = this.ctl
    ctl[CTL_T] = T; ctl[CTL_POS] = pos; ctl[CTL_LOGITS] = Number(logits)
    Atomics.add(ctl, CTL_CMD, 1)
    Atomics.notify(ctl, CTL_CMD)
    this.forward(T, pos, ctl[CTL_LOGITS])
    ctl.fill(0, CTL_COUNTERS) // every thread is past the last barrier
  }

  serve() {
    const ctl = this.ctl
    for (let seen = 0; ; seen++) {
      for (let spin = 0; Atomics.load(ctl, CTL_CMD) === seen;) if (++spin > SPIN) Atomics.wait(ctl, CTL_CMD, seen)
      this.forward(ctl[CTL_T], ctl[CTL_POS], ctl[CTL_LOGITS])
    }
  }

  forward(T, pos, logits) {
    const { k, p, local, tokens } = this, { c, shared } = p, { qkvRows } = c
    this.op = 0
    this.parallel(T, t => k.dequant(p.embed.q + tokens[t] * c.dim, p.embed.s + tokens[t] * c.dim / 16, c.dim, shared.h + 4 * t * c.dim))
    for (const w of p.layers) {
      this.normQuant(0, T, w.attnNorm)
      this.parallel(qkvRows / ROWS, i => {
        for (let t = 0; t < T; t++) this.matmul(w.qkv, i * ROWS, ROWS, local.x, t, shared.qkv + 4 * (t * qkvRows + i * ROWS))
      })
      // By query head, not by KV head: MiniCPM5 has 2 KV heads, too few to keep 4 threads busy.
      this.parallel(c.kvHeads, h => this.storeKV(w, h, T, pos))
      this.parallel(c.heads, qh => this.attend(w, qh, T, pos))
      this.parallel(c.dim / ROWS, i => {
        for (let t = 0; t < T; t++) {
          this.matmul(w.o, i * ROWS, ROWS, shared.att, t, local.tmp)
          k.add(shared.h + 4 * (t * c.dim + i * ROWS), local.tmp, ROWS)
        }
      })
      this.normQuant(0, T, w.ffnNorm)
      this.parallel(c.hidden / ROWS, i => {
        for (let t = 0; t < T; t++) {
          this.matmul(w.gate, i * ROWS, ROWS, local.x, t, local.gate)
          this.matmul(w.up, i * ROWS, ROWS, local.x, t, local.up)
          k.swiglu(local.gate, local.up, ROWS, local.gate)
          const at = t * c.hidden + i * ROWS
          k.quant_act(local.gate, ROWS, shared.ffn.a + at, shared.ffn.m + at, shared.ffn.s + at / 16)
        }
      })
      this.parallel(c.dim / ROWS, i => {
        for (let t = 0; t < T; t++) {
          this.matmul(w.down, i * ROWS, ROWS, shared.ffn, t, local.tmp)
          k.add(shared.h + 4 * (t * c.dim + i * ROWS), local.tmp, ROWS)
        }
      })
    }
    if (logits === LOGITS.NONE) return
    this.normQuant(T - 1, T, p.outNorm)
    const x = local.x, t = T - 1, e = p.output
    if (logits === LOGITS.TOP) {
      const sx = local.signed
      k.quant(local.norm, c.dim, sx.q, sx.s) // local.norm still holds token T - 1
      this.parallel(c.vocab / HEAD_ROWS, i => { this.maxima[i] = k.matmul_hi(e.hi + i * HEAD_ROWS * c.dim / 2, e.s + i * HEAD_ROWS * c.dim / 16,
        HEAD_ROWS, c.dim, sx.q, sx.s, sx.sums, shared.logits + 4 * i * HEAD_ROWS) })
    }
    else this.parallel(c.vocab / HEAD_ROWS, i => this.matmul(this.outputRows(i * HEAD_ROWS, HEAD_ROWS), 0, HEAD_ROWS, x, t, shared.logits + 4 * i * HEAD_ROWS))
  }

  // After a TOP pass, thread 0 only: the TOP ids with the highest approximate logits, and their exact logits
  // (the same bits an ALL pass gives). The cut is the TOP-th best chunk maximum: at least TOP rows reach it,
  // and no row beats its chunk's maximum, so only the rows of those TOP chunks can be candidates (a row of
  // another chunk can at most tie).
  top() {
    const { p: { shared }, local } = this, approx = this.logits, maxima = this.maxima
    const chunks = this.chunks.clear(), rows = this.rows.clear()
    maxima.forEach((max, chunk) => chunks.offer(max, chunk))
    const cut = chunks.values[TOP - 1]
    for (const chunk of chunks.ids) {
      for (let i = chunk * HEAD_ROWS; i < (chunk + 1) * HEAD_ROWS; i++) if (approx[i] >= cut) rows.offer(approx[i], i)
    }
    const ids = rows.ids, t = this.ctl[CTL_T] - 1
    ids.forEach((id, j) => this.matmul(this.outputRows(id, 1), 0, 1, local.x, t, shared.top + 4 * j))
    return { ids, logits: new Float32Array(approx.buffer, shared.top, TOP) }
  }

  // Rows [row, row+rows) of the output matrix with their Q8 codes rebuilt in this thread's buffer.
  outputRows(row, rows) {
    const { k, p: { c, output }, local } = this, at = row * c.dim
    k.join(output.hi + at / 2, output.lo + at / 2, rows * c.dim, local.rows)
    return { q: local.rows, s: output.s + at / 16, cols: c.dim }
  }

  // Thread-private RMSNorm and Q8 of the residual: every thread does it, so no barrier is needed.
  normQuant(from, T, g) {
    const { k, p: { c, shared }, local } = this
    for (let t = from; t < T; t++) {
      k.rmsnorm(shared.h + 4 * t * c.dim, g, c.dim, c.eps, local.norm)
      k.quant_act(local.norm, c.dim, local.x.a + t * c.dim, local.x.m + t * c.dim, local.x.s + t * c.dim / 16)
    }
  }

  // rows [row, row+rows) of weight matrix m times activation t of x (cols = m.cols).
  matmul(m, row, rows, x, t, out) {
    const n = m.cols
    this.k.matmul(m.q + row * n, m.s + row * n / 16, rows, n, x.a + t * n, x.m + t * n, x.s + t * n / 16, out)
  }

  // One KV head: rotate and store K and V for the T new positions.
  storeKV(w, h, T, pos) {
    const { k, p: { c, kv, rope, shared } } = this, { qRows, qkvRows, headDim: hd } = c
    const slot = w.kvSlot + h
    const kq = kv.kq + slot * CTX * hd, ks = kv.ks + slot * CTX * hd / 16, vq = kv.vq + slot * CTX * hd, vs = kv.vs + slot * CTX * hd / 16
    for (let t = 0; t < T; t++) {
      const at = pos + t, row = shared.qkv + 4 * t * qkvRows
      const key = row + 4 * (qRows + h * hd), value = key + 4 * c.kvHeads * hd
      k.rope(key, rope + 4 * at * hd)
      k.hadamard(key)
      k.quant(key, hd, kq + at * hd, ks + at * hd / 16)
      k.hadamard(value)
      k.quant(value, hd, vq + at * hd, vs + at * hd / 16)
    }
  }

  // One query head: attend over the cache of its KV head for the T new positions.
  attend(w, qh, T, pos) {
    const { k, p: { c, kv, rope, shared }, local } = this, { qRows, qkvRows, headDim: hd } = c
    const slot = w.kvSlot + Math.floor(qh / (c.heads / c.kvHeads)), scale = 1 / Math.sqrt(hd)
    const kq = kv.kq + slot * CTX * hd, ks = kv.ks + slot * CTX * hd / 16, vq = kv.vq + slot * CTX * hd, vs = kv.vs + slot * CTX * hd / 16
    for (let t = 0; t < T; t++) {
      const at = pos + t, query = shared.qkv + 4 * (t * qkvRows + qh * hd), out = t * qRows + qh * hd
      k.rope(query, rope + 4 * at * hd)
      k.hadamard(query)
      k.quant_act(query, hd, local.q.a, local.q.m, local.q.s)
      k.matmul(kq, ks, at + 1, hd, local.q.a, local.q.m, local.q.s, local.scores)
      k.softmax(local.scores, at + 1, scale)
      k.wsum(vq, vs, at + 1, local.scores, local.head)
      k.hadamard(local.head)
      k.quant_act(local.head, hd, shared.att.a + out, shared.att.m + out, shared.att.s + out / 16)
    }
  }
}

// The n largest values offered so far, best first, with their ids.
class Best {
  constructor(n) { Object.assign(this, { values: new Float32Array(n), ids: new Int32Array(n), kept: 0, floor: -Infinity }) }

  clear() { this.kept = 0; this.floor = -Infinity; return this }

  offer(v, id) {
    const { values, ids } = this, n = values.length
    if (v <= this.floor) return
    let j = this.kept < n ? this.kept++ : n - 1
    while (j > 0 && values[j - 1] < v) { values[j] = values[j - 1]; ids[j] = ids[j - 1]; j-- }
    values[j] = v; ids[j] = id
    if (this.kept === n) this.floor = values[n - 1]
  }
}

// Picks the next token: greedy at temperature 0, else top-k, then top-p, then a weighted draw.
export function sample(logits, n, { temperature, topK, topP }, random) {
  if (!temperature) {
    let best = 0
    for (let i = 1; i < n; i++) if (logits[i] > logits[best]) best = i
    return best
  }
  const top = new Best(topK)
  for (let i = 0; i < n; i++) top.offer(logits[i], i)
  const weights = Array.from(top.values.subarray(0, top.kept), v => Math.exp((v - top.values[0]) / temperature))
  const total = weights.reduce((a, b) => a + b)
  let kept = 0, mass = 0
  while (kept < weights.length && mass < topP * total) mass += weights[kept++]
  let r = random() * mass
  for (let i = 0; i < kept; i++) if ((r -= weights[i]) <= 0) return top.ids[i]
  return top.ids[kept - 1]
}

// DRY (p-e-w, text-generation-webui #5677, with the values its author recommends): a token that would make the end of
// said repeat an earlier run of it for n >= 2 tokens loses 0.8 * 1.75^(n - 2) of its logit. Returns the loss by token id.
// Unlike llama.cpp's DRY it has no sequence breakers and reads all of said. A run may cross the -1 after an answer, so
// an answer that opens like an earlier one, after the same ending, loses from its first token. A run stops at said[-1].
export function repeats(said) {
  const last = said.length - 1, loss = []
  for (let i = 0; i < last; i++) {
    let n = 0
    while (said[i - n] === said[last - n]) n++
    if (n > 1) loss[said[i + 1]] = Math.max(loss[said[i + 1]] ?? 0, 0.8 * 1.75 ** (n - 2))
  }
  return loss
}
