// The engine thread. The page starts this script as the leader: it downloads the model once (kept with
// the Cache API), runs thread 0 and turns chat turns into tokens. In a cross origin isolated page the
// leader starts more copies of this script as helpers, which only run forward passes over the shared
// memory. build.mjs bundles it into the page and defines WASM (llm.wasm, deflated, in base64).
import { readHeader, plan, loadWeights, fillRope, Engine, sample, repeats, BATCH, CTX, LOGITS } from './engine.js'
import { Tokenizer } from './tokenizer.js'
import { prompt } from './chat.js'

// Pinned to a revision: the file under a URL never changes, so neither does a copy the browser kept.
const MODEL = 'https://huggingface.co/openbmb/MiniCPM5-1B-GGUF/resolve/5385560dd3e232bcc3577fd9442c332cad2facbd/MiniCPM5-1B-Q8_0.gguf'
// MiniCPM5 model card for each mode; it names no top-k, so 50, the default of HF generate.
const SAMPLING = { think: { temperature: 0.9, topK: 50, topP: 0.95 }, fast: { temperature: 0.7, topK: 50, topP: 0.95 } }
const wasm = new Response(new Blob([Uint8Array.from(atob(WASM), c => c.charCodeAt(0))]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer()

// Chinese, Japanese and Korean characters. MiniCPM5 (trained on English and Chinese) drifts into Chinese in other
// languages, so their tokens are blocked unless the user writes such characters (README, Chat quality).
const CJK = /[\u2e80-\u9fff\uac00-\ud7af\uff00-\uffef]/
let engine, tokenizer, ends, cjk
let kvIds = [] // token ids whose K and V sit in the cache, position by position
let queue = Promise.resolve(), stopped = false, broken = false, draftSeq = 0, chatsWaiting = 0

// One task turn: messages that arrived meanwhile (stop, a newer draft) run before the work goes on.
const channel = new MessageChannel()
const yieldToMessages = () => new Promise(resolve => { channel.port1.onmessage = resolve; channel.port2.postMessage(0) })

async function openCache() {
  // Storage can be blocked (private windows, site settings): the model then loads without being kept.
  try { return await caches.open('llm.wasm') } catch { return undefined }
}

async function modelBody(cache) {
  const hit = await cache?.match(MODEL)
  const response = hit ?? await fetch(MODEL)
  if (!response.ok) throw new Error(`the model download failed: HTTP ${response.status}`)
  const total = +response.headers.get('content-length')
  if (hit || !cache) return { body: response.body, total, fromCache: Boolean(hit) }
  const [body, copy] = response.body.tee()
  cache.put(MODEL, new Response(copy, { headers: response.headers }))
    .catch(e => postMessage({ type: 'note', text: `The model was not kept for the next visit: ${e.message}` }))
  return { body, total, fromCache: false }
}

function startHelper(url, memory, module, p, tid) {
  const worker = new Worker(url)
  return new Promise((resolve, reject) => {
    worker.onmessage = ({ data }) => data.type === 'ready' ? resolve(worker) : reject(new Error(`helper ${tid}: ${data.text}`))
    worker.onerror = e => reject(new Error(`helper ${tid}: ${e.message}`))
    worker.postMessage({ type: 'help', memory, module, p, tid })
  })
}

async function load(threads, url) {
  const started = performance.now(), cache = await openCache()
  const { body, total, fromCache } = await modelBody(cache)
  // A damaged cached copy would fail the same way on every visit, so it goes when reading it fails.
  const dropCopy = async e => { if (fromCache) await cache.delete(MODEL); throw e }
  const chunks = body[Symbol.asyncIterator]()
  const header = await readHeader(chunks).catch(dropCopy)
  const p = plan(header.gguf, threads)
  const memory = new WebAssembly.Memory({ initial: p.pages, maximum: p.pages, shared: true })
  const module = await WebAssembly.compile(await wasm)
  const k = (await WebAssembly.instantiate(module, { env: { memory } })).exports
  const helpers = Promise.all(Array.from({ length: threads - 1 }, (_, i) => startHelper(url, memory, module, p, i + 1)))
  // Together, so a helper that fails to start stops the load at once, not after the whole download.
  await Promise.all([helpers, loadWeights(header, chunks, p, k, memory.buffer, loaded => postMessage({ type: 'progress', loaded, total })).catch(dropCopy)])
  fillRope(p, memory.buffer)
  engine = new Engine(k, memory.buffer, p, 0)
  tokenizer = new Tokenizer(header.gguf.meta)
  ends = [tokenizer.id('<|im_end|>'), tokenizer.id('</s>')]
  const utf8 = new TextDecoder()
  cjk = tokenizer.bytes.map(bytes => CJK.test(utf8.decode(bytes)))
  postMessage({ type: 'ready', threads, ms: performance.now() - started, fromCache, context: CTX })
}

function sharedPrefix(ids, limit) {
  let n = 0
  while (n < limit && n < kvIds.length && kvIds[n] === ids[n]) n++
  return n
}

// Runs ids[from..] through the model in passes of BATCH, logits (a LOGITS value) after the last pass. Returns
// how many of ids are in the cache now: fewer when cut() turned true before a pass.
async function prefill(ids, from, logits, cut) {
  let i = from
  for (; i < ids.length && !cut(); i += BATCH) {
    const chunk = ids.slice(i, i + BATCH)
    engine.tokens.set(chunk)
    engine.run(chunk.length, i, i + BATCH >= ids.length ? logits : LOGITS.NONE)
    kvIds = ids.slice(0, i + chunk.length)
    await yieldToMessages()
  }
  return Math.min(i, ids.length)
}

async function chat(messages, think) {
  // Room to answer: the oldest turns go first, never the system message (the MCP tools), the last question
  // or what followed it (the tool calls and results of its answer).
  const keep = messages[0].role === 'system' ? 1 : 0, question = messages.findLast(m => m.role === 'user')
  let ids = prompt(tokenizer, messages, think)
  while (ids.length > CTX / 2 && messages[keep] !== question) ids = prompt(tokenizer, messages = messages.toSpliced(keep, 1), think)
  if (ids.length >= CTX) return void postMessage({ type: 'refused', text: `This message is ${ids.length} tokens long and the context holds ${CTX}. Shorten it and send it again.` })
  const reuse = sharedPrefix(ids, ids.length - 1) // the last id must run for its logits
  // The earlier answers and this one: MiniCPM5 copies its earlier answers word for word unless repeats() holds it back.
  const said = messages.flatMap(m => m.role === 'assistant' ? [...tokenizer.encode(m.text), -1] : [])
  const blocked = messages.some(m => m.role === 'user' && CJK.test(m.text)) ? [] : cjk
  const t0 = performance.now()
  const done = await prefill(ids, reuse, LOGITS.TOP, () => stopped)
  const t1 = performance.now()
  const decoder = new TextDecoder(), sampling = think ? SAMPLING.think : SAMPLING.fast
  if (think) postMessage({ type: 'token', text: '<think>\n' }) // in the prompt, so the answer reads as the model wrote it
  let n = 0
  while (done === ids.length && kvIds.length < CTX && !stopped) {
    // No penalty while thinking (never measured, and the answer restates its draft) or with tools: answers name them
    // again, and held back, the model called the wrong tool in 4 of 25 turns (bench/tools-repeats.mjs).
    const top = engine.top(), loss = think || messages[0].text.includes('<tools>') ? [] : repeats(said)
    const logits = top.logits.map((logit, j) => blocked[top.ids[j]] ? -Infinity : logit - (loss[top.ids[j]] ?? 0))
    const id = top.ids[sample(logits, logits.length, sampling, Math.random)]
    if (ends.includes(id)) break
    n++
    said.push(id)
    postMessage({ type: 'token', text: decoder.decode(tokenizer.bytes[id], { stream: true }) })
    engine.tokens[0] = id
    engine.run(1, kvIds.length, LOGITS.TOP)
    kvIds.push(id)
    await yieldToMessages()
  }
  const tail = decoder.decode()
  if (tail) postMessage({ type: 'token', text: tail })
  postMessage({ type: 'done', prefill: { tokens: done - reuse, ms: t1 - t0 }, decode: { tokens: n, ms: performance.now() - t1 }, context: kvIds.length })
}

// Reads the whole prompt Send would make (history, the message being typed, the template tail) into the
// cache, so Send has only its last token left. No logits: nothing is sampled before Send.
async function draft(messages, text, think, seq) {
  const ids = prompt(tokenizer, [...messages, { role: 'user', text }], think)
  if (ids.length > CTX / 2) return
  await prefill(ids, sharedPrefix(ids, ids.length), LOGITS.NONE, () => seq !== draftSeq || chatsWaiting > 0)
}

// Relaxed SIMD (llm.wasm validates) and async iteration of a download stream (Chrome 124).
const supported = async () => WebAssembly.validate(await wasm) && Symbol.asyncIterator in ReadableStream.prototype

async function lead(data) {
  if (broken) return
  try {
    if (data.type === 'hello') postMessage({ type: 'hello', ok: await supported(), cached: Boolean(await (await openCache())?.match(MODEL)) })
    if (data.type === 'load') await load(data.threads, data.url)
    if (data.type === 'chat') { chatsWaiting--; await chat(data.messages, data.think) }
    if (data.type === 'draft' && data.seq === draftSeq) await draft(data.messages, data.text, data.think, data.seq)
  } catch (e) {
    broken = true // a pass may have stopped half way: the cache and the other threads are not safe to use
    postMessage({ type: 'error', text: e.message })
  }
}

async function help({ memory, module, p, tid }) {
  const k = (await WebAssembly.instantiate(module, { env: { memory } })).exports
  const helper = new Engine(k, memory.buffer, p, tid)
  postMessage({ type: 'ready' })
  try { helper.serve() } catch (e) { helper.fail(); throw e }
}

onmessage = ({ data }) => {
  if (data.type === 'help') return void help(data).catch(e => postMessage({ type: 'error', text: e.message }))
  if (data.type === 'stop') return void (stopped = true)
  if (data.type === 'chat') { stopped = false; chatsWaiting++ }
  if (data.type === 'draft') data.seq = ++draftSeq
  queue = queue.then(() => lead(data))
}
