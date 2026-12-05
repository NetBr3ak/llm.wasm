// Token ids must match the llama.cpp tokenizer (fixtures from llama-tokenize on the same GGUF).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { openSync, readSync, readFileSync } from 'node:fs'
import { parseGGUF } from '../gguf.js'
import { Tokenizer } from '../tokenizer.js'
import { MODEL } from './model-path.mjs'

const header = new Uint8Array(8 << 20)
readSync(openSync(MODEL), header, 0, header.length, 0)
const tok = new Tokenizer(parseGGUF(header).meta)
const fixtures = JSON.parse(readFileSync(new URL('tokenizer.fixtures.json', import.meta.url)))

test('encode matches llama.cpp', () => {
  for (const { text, ids } of fixtures) assert.deepEqual(tok.encode(text), ids, JSON.stringify(text))
})

test('decode round-trips bytes', () => {
  const utf8 = new TextDecoder()
  for (const { text, ids } of fixtures) {
    const bytes = ids.flatMap(id => [...tok.bytes[id]])
    assert.equal(utf8.decode(Uint8Array.from(bytes)), text.normalize('NFC'))
  }
})
