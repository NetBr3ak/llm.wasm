// The built page (npm test builds it first): one file, small enough for the first round trip, and
// nothing fetched besides the model.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { Script } from 'node:vm'
import { brotliCompressSync } from 'node:zlib'

const html = readFileSync(new URL('../dist/index.html', import.meta.url), 'utf8')
const MODEL = 'https://huggingface.co/Qwen/Qwen3-0.6B-GGUF/resolve/main/Qwen3-0.6B-Q8_0.gguf'

test('the page fits 14 KB with Brotli, the first flight of a new connection', () => {
  assert.ok(brotliCompressSync(html).length <= 14 * 1024)
})

test('the page loads nothing but the model', () => {
  assert.doesNotMatch(html, /\s(src|href)="(?!data:)/)
  const urls = new Set(html.match(/https?:\/\/[^\s'"`)]+/g))
  assert.deepEqual([...urls].sort(), [MODEL, 'http://www.w3.org/2000/svg'].sort())
})

test('the engine script holds llm.wasm and parses', () => {
  const engine = html.match(/<script type="text\/plain" id="engine">([\s\S]*?)<\/script>/)[1]
  assert.ok(engine.includes(readFileSync(new URL('../llm.wasm', import.meta.url)).toString('base64')))
  assert.doesNotThrow(() => new Script(engine))
})
