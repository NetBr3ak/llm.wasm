// Speed of two engine versions in one process on one set of weights, passes alternating, so load from other
// work on the machine hits both alike. A root is a checkout with llm.wasm built (node build.mjs); B, the
// candidate, gives the memory plan and the wasm for both, so this compares JS engines, not kernels. Prints tokens/s medians and the median of the paired B/A ratios.
// node bench/ab.mjs <root A> <root B> [pairs]   (A: e.g. a git worktree of main, B: this checkout)
import { createReadStream, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { Worker } from 'node:worker_threads'
import { MODEL } from '../test/model-path.mjs'

const roots = process.argv.slice(2, 4).map(root => resolve(root)), pairs = +(process.argv[4] ?? 5), threads = 4
const versions = await Promise.all(roots.map(root => import(`${root}/engine.js`)))
const { BATCH, LOGITS, readHeader, plan, loadWeights, fillRope } = versions[1]
const { Tokenizer } = await import(`${roots[1]}/tokenizer.js`)
const chunks = createReadStream(MODEL, { highWaterMark: 1 << 20 })[Symbol.asyncIterator]()
const header = await readHeader(chunks), p = plan(header.gguf, threads)
const memory = new WebAssembly.Memory({ initial: p.pages, maximum: p.pages, shared: true })
const module = await WebAssembly.compile(readFileSync(`${roots[1]}/llm.wasm`))
const k = (await WebAssembly.instantiate(module, { env: { memory } })).exports
await loadWeights(header, chunks, p, k, memory.buffer, () => {})
fillRope(p, memory.buffer)
const helpers = Array.from({ length: threads - 1 }, (_, i) =>
  new Worker(new URL('ab-helper.mjs', import.meta.url), { workerData: { memory, module, p, tid: i + 1, roots } }))
const engines = versions.map(m => new m.Engine(k, memory.buffer, p, 0)), ctl = engines[0].ctl
if (ctl.length > engines[1].ctl.length) throw new Error('A needs more pass counters than the plan of B holds: swap the roots')
const run = (v, T, pos, logits) => { ctl[7] = v; engines[v].run(T, pos, logits) }
const text = readFileSync(new URL('../models/wikitext-2-raw/wiki.test.raw', import.meta.url), 'utf8').slice(5000, 60000)
const ids = new Tokenizer(header.gguf.meta).encode(text)

// Reads ids[0, n) in passes of BATCH; logits only for the last token.
function prefill(v, n) {
  for (let i = 0; i < n; i += BATCH) {
    const T = Math.min(BATCH, n - i)
    engines[v].tokens.set(ids.slice(i, i + T))
    run(v, T, i, i + T >= n ? LOGITS.ALL : LOGITS.NONE)
  }
}
// Writes 64 tokens after a context of n, with the head the page uses (TOP, then top()).
function decode(v, n) {
  prefill(v, n)
  const started = performance.now()
  for (let pos = n; pos < n + 64; pos++) {
    engines[v].tokens[0] = ids[pos]
    run(v, 1, pos, LOGITS.TOP)
    engines[v].top()
  }
  return 64 / (performance.now() - started)
}
const timed = (v, n) => { const started = performance.now(); prefill(v, n); return n / (performance.now() - started) }
const cases = { prefill17: v => timed(v, 17), prefill500: v => timed(v, 500), prefill1500: v => timed(v, 1500), decode100: v => decode(v, 100), decode2000: v => decode(v, 2000) }

timed(0, 64); timed(1, 64) // warm-up
const median = a => a.toSorted((x, y) => x - y)[a.length >> 1]
for (const [name, measure] of Object.entries(cases)) {
  const rates = [[], []]
  for (let i = 0; i < pairs; i++) for (const v of i % 2 ? [1, 0] : [0, 1]) rates[v].push(1000 * measure(v))
  const ratios = rates[1].map((b, i) => b / rates[0][i])
  console.log(name, JSON.stringify({ A: +median(rates[0]).toFixed(1), B: +median(rates[1]).toFixed(1), ratio: +median(ratios).toFixed(3), ratios: ratios.map(r => +r.toFixed(3)) }))
}
helpers.forEach(w => w.terminate())
