// Chat answers for a blind quality test (README, Chat quality): setups x conversations x 3 seeds through chat.js and
// the engine, with the page's TOP head and sampling. Writes one JSON line per answer.
// Usage: node bench/chat.mjs <out.jsonl> [setup ...]
import { writeFileSync, appendFileSync } from 'node:fs'
import { openEngine } from '../test/node-engine.mjs'
import { prompt } from '../chat.js'
import { BATCH, LOGITS, sample } from '../engine.js'

const S1 = "You are MiniCPM5, a 1B language model by OpenBMB, running offline in the user's web browser. Always reply in the language of the user's last message."
const S2 = "Reply in the language of the user's last message."
const S3 = "You are MiniCPM5 by OpenBMB, running in the user's browser. Reply in the user's language." // the page's
const S4 = "You are MiniCPM5 by OpenBMB, running in the user's browser."
const SETUPS = {
  A: { system: null, block: false, think: false },
  B: { system: null, block: true, think: false },
  C: { system: S1, block: true, think: false },
  D: { system: S1, block: true, think: true },
  E: { system: S2, block: true, think: false },
  C3: { system: S3, block: true, think: false },
  C4: { system: S4, block: true, think: false },
}
const CONVERSATIONS = [
  ['Hi!', 'Kim jesteś?', '?', 'Nie rozumiem'],
  ['Kim jesteś?'],
  ['Cześć! Jak się masz?'],
  ['Napisz krótki wiersz o jesieni.'],
  ['Ile to jest 17 razy 23?'],
  ['Wyjaśnij w dwóch zdaniach, czym jest fotosynteza.'],
  ['What is the capital of Australia?'],
  ['Who are you?'],
  ['Polecisz mi jakąś książkę?', 'A coś krótszego?'],
]
const CJK = /[⺀-鿿가-힯＀-￯]/ // as in worker.js
const SAMPLING = { think: { temperature: 0.9, topK: 50, topP: 0.95 }, fast: { temperature: 0.7, topK: 50, topP: 0.95 } } // as in worker.js
// mulberry32: a seeded generator, so a run can be repeated answer for answer
const seeded = seed => () => { seed = seed + 0x6d2b79f5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296 }

const [out, ...only] = process.argv.slice(2)
if (!out) throw new Error('usage: node bench/chat.mjs <out.jsonl> [setup ...]')
const { engine, tokenizer, close } = await openEngine(4)
const utf8 = new TextDecoder()
const cjk = tokenizer.bytes.map(bytes => CJK.test(utf8.decode(bytes)))
const ends = [tokenizer.id('<|im_end|>'), tokenizer.id('</s>')]

function answer(messages, setup, random) {
  const ids = prompt(tokenizer, messages, setup.think)
  for (let i = 0; i < ids.length; i += BATCH) {
    engine.tokens.set(ids.slice(i, i + BATCH))
    engine.run(Math.min(BATCH, ids.length - i), i, i + BATCH >= ids.length ? LOGITS.TOP : LOGITS.NONE)
  }
  const reply = [], limit = setup.think ? 700 : 160
  for (let pos = ids.length; reply.length < limit; pos++) {
    const top = engine.top(), logits = top.logits.map((logit, j) => setup.block && cjk[top.ids[j]] ? -Infinity : logit)
    const id = top.ids[sample(logits, logits.length, setup.think ? SAMPLING.think : SAMPLING.fast, random)]
    if (ends.includes(id)) break
    reply.push(id); engine.tokens[0] = id; engine.run(1, pos, LOGITS.TOP)
  }
  const text = utf8.decode(Uint8Array.from(reply.flatMap(id => [...tokenizer.bytes[id]])))
  return { text: (setup.think ? '<think>\n' : '') + text, tokens: reply.length, hitLimit: reply.length >= limit }
}

writeFileSync(out, '')
for (const [name, setup] of Object.entries(SETUPS).filter(([n]) => !only.length || only.includes(n)))
  for (const [c, questions] of CONVERSATIONS.entries()) for (let seed = 1; seed <= 3; seed++) {
    const random = seeded(1000 * c + seed), messages = setup.system ? [{ role: 'system', text: setup.system }] : []
    for (const [turn, question] of questions.entries()) {
      messages.push({ role: 'user', text: question })
      const t0 = performance.now(), a = answer(messages, setup, random)
      appendFileSync(out, JSON.stringify({ setup: name, conv: c, seed, turn, question, ...a, ms: Math.round(performance.now() - t0) }) + '\n')
      messages.push({ role: 'assistant', text: a.text })
    }
  }
close()
