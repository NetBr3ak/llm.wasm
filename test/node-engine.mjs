// Runs the engine in Node: thread 0 here, threads 1..n-1 in worker_threads (node-helper.mjs).
import { createReadStream, readFileSync } from 'node:fs'
import { Worker } from 'node:worker_threads'
import { readHeader, plan, loadWeights, fillRope, Engine } from '../engine.js'
import { Tokenizer } from '../tokenizer.js'
import { MODEL } from './model-path.mjs'

export async function openEngine(threads = 1, file = MODEL) {
  const chunks = createReadStream(file, { highWaterMark: 1 << 20 })[Symbol.asyncIterator]()
  const header = await readHeader(chunks)
  const p = plan(header.gguf, threads)
  const memory = new WebAssembly.Memory({ initial: p.pages, maximum: p.pages, shared: true })
  const module = await WebAssembly.compile(readFileSync(new URL('../llm.wasm', import.meta.url)))
  const k = (await WebAssembly.instantiate(module, { env: { memory } })).exports
  await loadWeights(header, chunks, p, k, memory.buffer, () => {})
  fillRope(p, memory.buffer)
  const helpers = Array.from({ length: threads - 1 }, (_, i) =>
    new Worker(new URL('node-helper.mjs', import.meta.url), { workerData: { memory, module, p, tid: i + 1 } }))
  const engine = new Engine(k, memory.buffer, p, 0)
  return { engine, p, tokenizer: new Tokenizer(header.gguf.meta), close: () => helpers.forEach(w => w.terminate()) }
}
