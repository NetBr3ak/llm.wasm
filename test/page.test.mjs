import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { gzipSync } from 'node:zlib'

const html = readFileSync(new URL('../dist/index.html', import.meta.url), 'utf8')
const WLLAMA = 'https://cdn.jsdelivr.net/npm/@wllama/wllama@4.1.0/esm/'
const QWEN = 'https://huggingface.co/unsloth/Qwen3.5-4B-GGUF/resolve/e87f176479d0855a907a41277aca2f8ee7a09523/'
const SMALL = 'https://huggingface.co/unsloth/Qwen3.5-2B-GGUF/resolve/f6d5376be1edb4d416d56da11e5397a961aca8ae/'

test('the page fits 20,000 bytes with gzip', () => {
  assert.ok(gzipSync(html, { level: 9 }).length <= 20_000)
})

test('the page loads nothing but wllama and the model', () => {
  assert.doesNotMatch(html, /\ssrc="/)
  assert.deepEqual(html.match(/<link [^>]*>/g).filter(link => !/href="data:|rel="(?:canonical|alternate)"/.test(link)), [])
  const urls = new Set(html.match(/https?:\/\/[^\s'"`)]+/g))
  const site = 'https://netbr3ak.github.io/llm.wasm/'
  assert.deepEqual([...urls].sort(), [`${WLLAMA}index.min.js`, `${WLLAMA}wasm/wllama.wasm`, 'https://cdn.jsdelivr.net/npm/@wllama/wllama-compat@4.1.0/wasm/wllama.wasm', `${QWEN}Qwen3.5-4B-Q4_0.gguf`, `${SMALL}Qwen3.5-2B-Q4_0.gguf`, `${SMALL}mmproj-F16.gguf`, site, `${site}pl/`, `${site}og.png`, 'https://github.com/NetBr3ak/llm.wasm', 'https://schema.org', 'http://www.w3.org/2000/svg'].sort())
})
