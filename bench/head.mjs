// The approximate LM head against the exact one, on real text: at each position, the worst rank (in the
// approximate head's order) of the exact top 20. engine.js passes the TOP (128) best rows on, so the
// maximum must stay well under 128.
// node bench/head.mjs <text file>... [--threads 4] [--positions 500]
import { readFileSync } from 'node:fs'
import { parseArgs } from 'node:util'
import { openEngine } from '../test/node-engine.mjs'
import { LOGITS } from '../engine.js'

const { values, positionals } = parseArgs({ allowPositionals: true, options: { threads: { type: 'string', default: '4' }, positions: { type: 'string', default: '500' } } })
const { engine, tokenizer, close } = await openEngine(+values.threads)
const ids = tokenizer.encode(positionals.map(file => readFileSync(file, 'utf8')).join('\n')).slice(0, +values.positions)
const byValue = logits => Array.from(logits.keys()).sort((a, b) => logits[b] - logits[a])
const worst = ids.map((id, pos) => {
  engine.tokens[0] = id
  engine.run(1, pos, LOGITS.TOP)
  const rank = new Map(byValue(engine.logits.slice()).map((row, r) => [row, r]))
  engine.run(1, pos, LOGITS.ALL)
  return Math.max(...byValue(engine.logits).slice(0, 20).map(row => rank.get(row)))
}).sort((a, b) => a - b)
close()
const at = q => worst[Math.min(worst.length - 1, Math.floor(q * worst.length))]
console.log(`${worst.length} positions, worst rank of the exact top 20 in the approximate order: median ${at(0.5)}, p99 ${at(0.99)}, max ${worst.at(-1)}`)
