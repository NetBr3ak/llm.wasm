// Repeats test (README, Repeats): does a penalty stop MiniCPM5 from copying its earlier answers in a chat? 10 chats of
// 3 to 6 turns and 2 that ask for a repeat, 3 seeds each, through chat.js and the engine with the page's system prompt,
// CJK block, sampling and cache reuse; each setup adds one penalty. Writes one JSON line per answer; with "score", prints
// the copy metrics.
// Usage: node bench/repeats.mjs <out.jsonl> [setup ...]    node bench/repeats.mjs score <file.jsonl> ...
import { readFileSync, writeFileSync, appendFileSync } from 'node:fs'
import { openEngine } from '../test/node-engine.mjs'
import { prompt } from '../chat.js'
import { BATCH, LOGITS, sample, repeats } from '../engine.js'

const SYSTEM = "You are MiniCPM5 by OpenBMB, running in the user's browser. Reply in the user's language." // as in index.html
const CJK = /[⺀-鿿가-힯＀-￯]/ // as in worker.js
// penalty(logits, ids, said, context): logits of the top candidates (ids); said holds the earlier answers (each
// followed by -1) and this one so far, as in worker.js; context is every token id in the cache.
const presence = p => (logits, ids, said) => logits.map((l, j) => said.includes(ids[j]) ? l - p : l)
const ctrl = p => (logits, ids, said) => logits.map((l, j) => said.includes(ids[j]) ? (l > 0 ? l / p : l * p) : l)
const lossOf = sequence => (logits, ids) => { const loss = repeats(sequence); return logits.map((l, j) => l - (loss[ids[j]] ?? 0)) }
const SETUPS = {
  R0: {}, // the page before the test
  P05: { penalty: presence(0.5) },
  P10: { penalty: presence(1) },
  P15: { penalty: presence(1.5) },
  RP12: { penalty: ctrl(1.2) },
  DRY: { penalty: (logits, ids, said, context) => lossOf(context)(logits, ids) },
  DRYA: { penalty: (logits, ids, said) => lossOf(said)(logits, ids) }, // the page now
  T09: { temperature: 0.9 },
}
const CONVERSATIONS = [
  ['dgf', 'Siemka', 'Co?', 'Do you speak polish?', 'Nie', 'no'], // a user's chat, 2026-12-06
  ['Hi!', 'Kim jesteś?', '?', 'Nie rozumiem'], // a user's chat, 2026-12-06
  ['What is 2+2?', 'And 3+3?', 'ok', 'thanks'],
  ['Tell me a joke.', 'Another one.', 'One more.'],
  ['Napisz haiku o morzu.', 'Jeszcze jedno.', 'Dzięki!'],
  ['What is the capital of France?', 'Why?', 'no', '?'],
  ['Hello', 'What can you do?', 'yes', 'Tak'],
  ['Polecisz mi jakąś książkę?', 'A coś krótszego?', 'Nie'],
  ['Who are you?', 'Who made you?', 'Really?'],
  ['Explain recursion in one sentence.', 'Simpler.', 'Even simpler.'],
]
// Chats that ask for a repeat, where a copy is the right answer: what the penalty costs. score() leaves them out.
const ASKED = [
  ['Write a JavaScript function that adds two numbers.', 'Add a comment above it.', 'Show the function once more, unchanged.'],
  ['Name three colours.', 'Say that again, word for word.', 'Once more, please.'],
]
// mulberry32: a seeded generator, so a run can be repeated answer for answer
const seeded = seed => () => { seed = seed + 0x6d2b79f5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296 }

// exact: the answer equals an earlier one of its chat; copy: the share of its word 4-grams found in earlier answers.
function score(files) {
  const grams = text => { const w = text.toLowerCase().match(/[\p{L}\p{N}']+/gu) ?? []; return w.length < 4 ? [w.join(' ')] : w.slice(3).map((_, i) => w.slice(i, i + 4).join(' ')) }
  const by = {}
  for (const r of files.flatMap(f => readFileSync(f, 'utf8').trim().split('\n').map(JSON.parse)).filter(r => r.conv < CONVERSATIONS.length)) {
    const earlier = r.history.filter(h => h.startsWith('assistant: ')).map(h => h.slice(11).trim())
    const s = by[r.setup] ??= { answers: 0, later: 0, exact: 0, copy: 0, half: 0, tokens: 0, limit: 0 }
    s.answers++; s.tokens += r.tokens; s.limit += r.hitLimit
    if (!earlier.length) continue
    const seen = new Set(earlier.flatMap(grams)), g = grams(r.text), share = g.filter(x => seen.has(x)).length / g.length
    s.later++; s.exact += earlier.includes(r.text.trim()); s.copy += share; s.half += share >= 0.5
  }
  console.log('setup answers later-turns exact-copies copy-share copy>=50% tokens/answer at-limit')
  for (const [k, s] of Object.entries(by)) console.log(k, s.answers, s.later, s.exact, (s.copy / s.later).toFixed(2), s.half, (s.tokens / s.answers).toFixed(1), s.limit)
}

const [out, ...only] = process.argv.slice(2)
if (!out) throw new Error('usage: node bench/repeats.mjs <out.jsonl> [setup ...] or node bench/repeats.mjs score <file.jsonl> ...')
if (out === 'score') score(only)
else {
  const { engine, tokenizer, close } = await openEngine(4)
  const utf8 = new TextDecoder()
  const cjk = tokenizer.bytes.map(bytes => CJK.test(utf8.decode(bytes)))
  const ends = [tokenizer.id('<|im_end|>'), tokenizer.id('</s>')]
  let kvIds = [] // as in worker.js: a turn reads only what differs from the cache

  const answer = (messages, setup, random) => {
    const ids = prompt(tokenizer, messages, false)
    let from = 0
    while (from < ids.length - 1 && from < kvIds.length && kvIds[from] === ids[from]) from++
    for (let i = from; i < ids.length; i += BATCH) {
      engine.tokens.set(ids.slice(i, i + BATCH))
      engine.run(Math.min(BATCH, ids.length - i), i, i + BATCH >= ids.length ? LOGITS.TOP : LOGITS.NONE)
    }
    kvIds = ids.slice()
    const said = messages.flatMap(m => m.role === 'assistant' ? [...tokenizer.encode(m.text), -1] : [])
    const reply = [], limit = 160, sampling = { temperature: setup.temperature ?? 0.7, topK: 50, topP: 0.95 }
    while (reply.length < limit) {
      const top = engine.top()
      let logits = top.logits.map((logit, j) => cjk[top.ids[j]] ? -Infinity : logit)
      if (setup.penalty) logits = setup.penalty(logits, top.ids, said, kvIds)
      const id = top.ids[sample(logits, logits.length, sampling, random)]
      if (ends.includes(id)) break
      reply.push(id); said.push(id)
      engine.tokens[0] = id; engine.run(1, kvIds.length, LOGITS.TOP); kvIds.push(id)
    }
    return { text: utf8.decode(Uint8Array.from(reply.flatMap(id => [...tokenizer.bytes[id]]))), tokens: reply.length, hitLimit: reply.length >= limit }
  }

  writeFileSync(out, '')
  for (const [name, setup] of Object.entries(SETUPS).filter(([n]) => !only.length || only.includes(n)))
    for (const [c, questions] of [...CONVERSATIONS, ...ASKED].entries()) for (let seed = 1; seed <= 3; seed++) {
      const random = seeded(1000 * c + seed), messages = [{ role: 'system', text: SYSTEM }]
      for (const [turn, question] of questions.entries()) {
        messages.push({ role: 'user', text: question })
        const t0 = performance.now(), a = answer(messages, setup, random)
        const history = messages.slice(1, -1).map(m => `${m.role}: ${m.text}`)
        appendFileSync(out, JSON.stringify({ setup: name, conv: c, seed, turn, question, history, ...a, ms: Math.round(performance.now() - t0) }) + '\n')
        messages.push({ role: 'assistant', text: a.text })
      }
    }
  close()
}
