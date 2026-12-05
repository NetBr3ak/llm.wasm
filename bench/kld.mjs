// Quality against the BF16 model: KL divergence, top-1 agreement and perplexity on the logits file
// that llama-perplexity --kl-divergence-base writes, so the numbers compare 1:1 with those of llama.cpp.
// Usage: node bench/kld.mjs <base.kld> [threads] [chunks]
import { openSync, readSync } from 'node:fs'
import { openEngine } from '../test/node-engine.mjs'
import { BATCH } from '../engine.js'

const [file, threads = '4', chunks] = process.argv.slice(2)
const fd = openSync(file)
const read = (bytes, at) => { const b = Buffer.alloc(bytes); readSync(fd, b, 0, bytes, at); return b }
const head = read(20, 0)
if (head.toString('latin1', 0, 8) !== '_logits_') throw new Error('not a llama-perplexity logits file')
const nCtx = head.readUInt32LE(8), nVocab = head.readInt32LE(12), fileChunks = head.readInt32LE(16)
const nChunk = Math.min(fileChunks, chunks ?? Infinity)
const tokens = new Int32Array(read(4 * nCtx * fileChunks, 20).buffer.slice(0))
const first = nCtx >> 1, rows = nCtx - 1 - first, nv = 2 * ((nVocab + 1) >> 1) + 4
let at = 20 + 4 * nCtx * fileChunks

const { engine, close } = await openEngine(+threads)
let count = 0, kld = 0, same = 0, nll = 0, nllBase = 0
for (let c = 0; c < nChunk; c++) {
  const base = read(2 * rows * nv, at); at += 2 * rows * nv
  const seq = tokens.subarray(c * nCtx, (c + 1) * nCtx)
  for (let i = 0; i < first; i += BATCH) { // context half: no logits needed
    const n = Math.min(BATCH, first - i)
    engine.tokens.set(seq.subarray(i, i + n))
    engine.run(n, i, false)
  }
  for (let j = 0; j < rows; j++) {
    engine.tokens[0] = seq[first + j]
    engine.run(1, first + j, true)
    const logits = engine.logits, row = j * nv * 2
    let max = -Infinity, top = 0
    for (let i = 0; i < nVocab; i++) if (logits[i] > max) { max = logits[i]; top = i }
    let sum = 0
    for (let i = 0; i < nVocab; i++) sum += Math.exp(logits[i] - max)
    const lse = max + Math.log(sum), scale = base.readFloatLE(row), minLog = base.readFloatLE(row + 4)
    const baseLog = i => scale * base.readUInt16LE(row + 8 + 2 * i) + minLog
    let k = 0, topBase = 0, best = -Infinity
    for (let i = 0; i < nVocab; i++) {
      const lb = baseLog(i)
      if (lb > best) { best = lb; topBase = i }
      if (lb > -16) k += Math.exp(lb) * (lb - logits[i] + lse)
    }
    const next = seq[first + j + 1]
    kld += k; same += top === topBase; nll += lse - logits[next]; nllBase -= baseLog(next); count++
  }
  process.stdout.write(`\rchunk ${c + 1}/${nChunk}  KLD ${(kld / count).toFixed(6)}  same top ${(100 * same / count).toFixed(3)} %`)
}
console.log(`\nPPL ${Math.exp(nll / count).toFixed(4)} (base ${Math.exp(nllBase / count).toFixed(4)}, ratio ${Math.exp((nll - nllBase) / count).toFixed(6)}), ${count} tokens`)
close()
