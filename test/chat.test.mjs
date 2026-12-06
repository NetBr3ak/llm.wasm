// The chat template in chat.js against HF: the same conversations rendered with chat_template.jinja (jinja2
// sandbox, as apply_chat_template) and tokenized with tokenizer.json, for openbmb/MiniCPM5-1B (2026-12-06).
// The tools system message comes from mcp.js. A control token typed into a tool result stays text here (HF
// would read it as the token), so the fixture encodes that one result plainly.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { openSync, readSync, readFileSync } from 'node:fs'
import { parseGGUF } from '../gguf.js'
import { Tokenizer } from '../tokenizer.js'
import { prompt } from '../chat.js'
import { system } from '../mcp.js'
import { MINICPM5 } from './model-path.mjs'

const header = new Uint8Array(8 << 20)
readSync(openSync(MINICPM5), header, 0, header.length, 0)
const tokenizer = new Tokenizer(parseGGUF(header).meta)
const { tools, cases } = JSON.parse(readFileSync(new URL('chat.fixtures.json', import.meta.url)))

for (const c of cases) {
  test(`prompt equals the HF chat template: ${c.name}`, () => {
    const messages = c.tools ? [{ role: 'system', text: system(tools) }, ...c.messages] : c.messages
    assert.deepEqual(prompt(tokenizer, messages, c.think), c.ids)
  })
}
