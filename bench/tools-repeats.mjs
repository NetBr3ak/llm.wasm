// Does the repeat penalty break tool calls (README, Repeats)? 2 chats that ask for DeepWiki-like tools (fake tools,
// fake results) in 2 and 3 turns, 5 seeds each, through chat.js, mcp.js and the engine with the page's sampling.
// A turn is right when one of its calls has the expected tool and repository. With "score": right turns, calls, and
// malformed calls (an unknown tool, or a repository that is not owner/repo).
// Usage: node bench/tools-repeats.mjs <out.jsonl> [setup ...]    node bench/tools-repeats.mjs score <file.jsonl> ...
import { readFileSync, writeFileSync, appendFileSync } from 'node:fs'
import { openEngine } from '../test/node-engine.mjs'
import { prompt } from '../chat.js'
import { BATCH, LOGITS, sample, repeats } from '../engine.js'
import { system, calls } from '../mcp.js'

const SYSTEM = "You are MiniCPM5 by OpenBMB, running in the user's browser. Reply in the user's language." // as in index.html
const CJK = /[⺀-鿿가-힯＀-￯]/ // as in worker.js
const REPO = { repoName: { type: 'string', description: 'GitHub repository: owner/repo (e.g. "facebook/react")' } }
const TOOLS = [
  { name: 'read_wiki_structure', description: 'Get a list of documentation topics for a GitHub repository', inputSchema: { type: 'object', properties: REPO, required: ['repoName'] } },
  { name: 'read_wiki_contents', description: 'View documentation about a GitHub repository', inputSchema: { type: 'object', properties: REPO, required: ['repoName'] } },
  { name: 'ask_question', description: 'Ask any question about a GitHub repository', inputSchema: { type: 'object', properties: { ...REPO, question: { type: 'string', description: 'The question to ask about the repository' } }, required: ['repoName', 'question'] } },
]
const RESULT = { 'facebook/react': '1. Overview\n2. Reconciler\n3. Hooks\n4. Server Components', 'vuejs/core': '1. Overview\n2. Reactivity\n3. Compiler\n4. Runtime', 'sveltejs/svelte': '1. Overview\n2. Compiler\n3. Runes\n4. Transitions' }
// Each turn: the question, the tool and the repository a right call names.
const CHATS = [
  [['Use read_wiki_structure for facebook/react, then name two of its topics.', 'read_wiki_structure', 'facebook/react'],
   ['Now the same for vuejs/core.', 'read_wiki_structure', 'vuejs/core'],
   ['And for sveltejs/svelte.', 'read_wiki_structure', 'sveltejs/svelte']],
  [['Ask DeepWiki how hooks work in facebook/react.', 'ask_question', 'facebook/react'],
   ['Ask it the same about the composition API in vuejs/core.', 'ask_question', 'vuejs/core']],
]
// When repeats() applies, from the ids said so far (the earlier answers and this one) and the id of <function.
const SETUPS = {
  R0: () => false, // no penalty: the page with tools
  DRYA: () => true, // the penalty of a plain chat
  DRYG: (said, call) => !said.includes(call), // DRYA until the answer writes <function
}
// mulberry32: a seeded generator, so a run can be repeated answer for answer
const seeded = seed => () => { seed = seed + 0x6d2b79f5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296 }

function score(files) {
  const by = {}
  for (const r of files.flatMap(f => readFileSync(f, 'utf8').trim().split('\n').map(JSON.parse))) {
    const s = by[r.setup] ??= { turns: 0, right: 0, calls: 0, malformed: 0 }
    s.turns++; s.right += r.right; s.calls += r.calls.length
    s.malformed += r.calls.filter(c => !TOOLS.some(t => t.name === c.name) || !/^[\w.-]+\/[\w.-]+$/.test(c.args.repoName ?? '')).length
  }
  console.log('setup turns right-turns calls malformed-calls')
  for (const [k, s] of Object.entries(by)) console.log(k, s.turns, s.right, s.calls, s.malformed)
}

const [out, ...only] = process.argv.slice(2)
if (!out) throw new Error('usage: node bench/tools-repeats.mjs <out.jsonl> [setup ...] or node bench/tools-repeats.mjs score <file.jsonl> ...')
if (out === 'score') score(only)
else {
  const { engine, tokenizer, close } = await openEngine(4)
  const utf8 = new TextDecoder()
  const cjk = tokenizer.bytes.map(bytes => CJK.test(utf8.decode(bytes)))
  const ends = [tokenizer.id('<|im_end|>'), tokenizer.id('</s>')]
  const call = tokenizer.id('<function')
  let kvIds = [] // as in worker.js: a turn reads only what differs from the cache

  const answer = (messages, penalize, random) => {
    const ids = prompt(tokenizer, messages, false)
    let from = 0
    while (from < ids.length - 1 && from < kvIds.length && kvIds[from] === ids[from]) from++
    for (let i = from; i < ids.length; i += BATCH) {
      engine.tokens.set(ids.slice(i, i + BATCH))
      engine.run(Math.min(BATCH, ids.length - i), i, i + BATCH >= ids.length ? LOGITS.TOP : LOGITS.NONE)
    }
    kvIds = ids.slice()
    const said = messages.flatMap(m => m.role === 'assistant' ? [...tokenizer.encode(m.text), -1] : [])
    const reply = []
    while (reply.length < 200) {
      const top = engine.top(), loss = penalize(said, call) ? repeats(said) : []
      const logits = top.logits.map((logit, j) => cjk[top.ids[j]] ? -Infinity : logit - (loss[top.ids[j]] ?? 0))
      const id = top.ids[sample(logits, logits.length, { temperature: 0.7, topK: 50, topP: 0.95 }, random)]
      if (ends.includes(id)) break
      reply.push(id); said.push(id)
      engine.tokens[0] = id; engine.run(1, kvIds.length, LOGITS.TOP); kvIds.push(id)
    }
    return utf8.decode(Uint8Array.from(reply.flatMap(id => [...tokenizer.bytes[id]])))
  }

  writeFileSync(out, '')
  for (const [name, penalize] of Object.entries(SETUPS).filter(([n]) => !only.length || only.includes(n)))
    for (const [c, chat] of CHATS.entries()) for (let seed = 1; seed <= 5; seed++) {
      const random = seeded(500 * c + seed), messages = [{ role: 'system', text: `${SYSTEM}\n\n${system(TOOLS)}` }]
      for (const [turn, [question, tool, repo]] of chat.entries()) {
        messages.push({ role: 'user', text: question })
        const text = answer(messages, penalize, random), found = calls(text, TOOLS)
        messages.push({ role: 'assistant', text })
        let final = ''
        if (found.length) {
          messages.push({ role: 'tool', results: found.map(f => RESULT[f.args.repoName] ?? 'Error: no wiki for this repository') })
          final = answer(messages, penalize, random)
          messages.push({ role: 'assistant', text: final })
        }
        const right = found.some(f => f.name === tool && f.args.repoName === repo)
        appendFileSync(out, JSON.stringify({ setup: name, chat: c, seed, turn, question, text, right, calls: found, final }) + '\n')
      }
    }
  close()
}
