// Leader thread: downloads the model once (Cache API), runs thread 0 of the engine, spawns the helpers,
// and turns chat turns into tokens. The page talks to it by messages; stop is a shared flag the page
// clears before each turn and sets to stop it.
import { readHeader, plan, loadWeights, fillRope, Engine, sample, BATCH, CTX } from './engine.js'
import { Tokenizer } from './tokenizer.js'

const MODEL = 'https://huggingface.co/Qwen/Qwen3-0.6B-GGUF/resolve/main/Qwen3-0.6B-Q8_0.gguf'
// Qwen3 recommendations for each mode (model card).
const SAMPLING = { think: { temperature: 0.6, topK: 20, topP: 0.95 }, fast: { temperature: 0.7, topK: 20, topP: 0.8 } }

let engine, tokenizer, stop, vocab, special
let cached = [] // token ids whose K and V sit in the cache, position by position

async function modelBody() {
  const cache = await caches.open('llm.wasm')
  const hit = await cache.match(MODEL)
  if (hit) return { body: hit.body, total: +hit.headers.get('content-length'), cached: true }
  const response = await fetch(MODEL)
  if (!response.ok) throw new Error(`model download failed: HTTP ${response.status}`)
  const [body, copy] = response.body.tee()
  cache.put(MODEL, new Response(copy, { headers: response.headers }))
    .catch(e => postMessage({ type: 'note', text: `The model was not cached: ${e.message}` }))
  return { body, total: +response.headers.get('content-length'), cached: false }
}

function startHelper(memory, module, p, tid) {
  const worker = new Worker(new URL('helper.js', import.meta.url), { type: 'module' })
  return new Promise((resolve, reject) => {
    worker.onmessage = () => resolve(worker)
    worker.onerror = e => reject(new Error(`helper ${tid}: ${e.message}`))
    worker.postMessage({ memory, module, p, tid })
  })
}

async function load(threads) {
  const started = performance.now()
  const [{ body, total, cached: fromCache }, module] = await Promise.all([modelBody(), WebAssembly.compileStreaming(fetch('llm.wasm'))])
  const chunks = body[Symbol.asyncIterator]()
  const header = await readHeader(chunks)
  const p = plan(header.gguf, threads)
  const memory = new WebAssembly.Memory({ initial: p.pages, maximum: p.pages, shared: true })
  const k = (await WebAssembly.instantiate(module, { env: { memory } })).exports
  const helpers = Promise.all(Array.from({ length: threads - 1 }, (_, i) => startHelper(memory, module, p, i + 1)))
  await loadWeights(header, chunks, p, k, memory.buffer, loaded => postMessage({ type: 'progress', loaded, total }))
  fillRope(p, memory.buffer)
  await helpers
  engine = new Engine(k, memory.buffer, p, 0)
  tokenizer = new Tokenizer(header.gguf.meta)
  const unused = header.gguf.meta['tokenizer.ggml.token_type'].indexOf(5) // padding rows of the tied head
  vocab = unused < 0 ? p.c.vocab : unused
  special = { start: tokenizer.id('<|im_start|>'), end: tokenizer.id('<|im_end|>'), newline: tokenizer.encode('\n') }
  postMessage({ type: 'ready', threads, ms: performance.now() - started, cached: fromCache, context: CTX })
}

// ChatML; earlier answers go in without their thinking, as the Qwen3 template does.
function prompt(messages, think) {
  const turn = (role, text) => [special.start, ...tokenizer.encode(`${role}\n${text}`), special.end, ...special.newline]
  const ids = messages.flatMap(m => turn(m.role, m.role === 'assistant' ? m.text.replace(/<think>[\s\S]*?<\/think>\s*/, '') : m.text))
  return [...ids, special.start, ...tokenizer.encode(think ? 'assistant\n' : 'assistant\n<think>\n\n</think>\n\n')]
}

// Runs ids[from..] through the model; logits come out for the last one only.
function prefill(ids, from) {
  for (let i = from; i < ids.length; i += BATCH) {
    const chunk = ids.slice(i, i + BATCH)
    engine.tokens.set(chunk)
    engine.run(chunk.length, i, i + BATCH >= ids.length)
  }
}

function chat(messages, think) {
  let ids = prompt(messages, think)
  while (ids.length > CTX / 2 && messages.length > 1) ids = prompt(messages = messages.slice(1), think) // keep room to answer
  if (ids.length >= CTX) throw new Error(`the message is longer than the ${CTX}-token context`)
  let reuse = 0
  while (reuse < ids.length - 1 && reuse < cached.length && cached[reuse] === ids[reuse]) reuse++ // the last id must run for its logits
  const t0 = performance.now()
  prefill(ids, reuse)
  const t1 = performance.now(), read = ids.length - reuse
  cached = ids // grows with each written token
  const decoder = new TextDecoder(), sampling = think ? SAMPLING.think : SAMPLING.fast
  let n = 0
  while (cached.length < CTX && !Atomics.load(stop, 0)) {
    const id = sample(engine.logits, vocab, sampling, Math.random)
    if (id === special.end) break
    n++
    postMessage({ type: 'token', text: decoder.decode(tokenizer.bytes[id], { stream: true }) })
    engine.tokens[0] = id
    engine.run(1, cached.length, true)
    cached.push(id)
  }
  const t2 = performance.now()
  postMessage({ type: 'done', prefill: { tokens: read, ms: t1 - t0 }, decode: { tokens: n, ms: t2 - t1 }, context: cached.length })
}

onmessage = async ({ data }) => {
  try {
    if (data.type === 'load') { stop = new Int32Array(data.stop); await load(data.threads) }
    if (data.type === 'chat') chat(data.messages, data.think)
  } catch (e) {
    postMessage({ type: 'error', text: e.message })
  }
}

caches.open('llm.wasm').then(cache => cache.match(MODEL))
  .then(hit => postMessage({ type: 'hello', cached: Boolean(hit) }), e => postMessage({ type: 'error', text: e.message }))
