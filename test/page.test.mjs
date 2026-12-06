// The built page (npm test builds it first): one file, small enough for the first round trip, and
// nothing fetched besides the model.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { Script } from 'node:vm'
import { gzipSync, inflateRawSync } from 'node:zlib'

const html = readFileSync(new URL('../dist/index.html', import.meta.url), 'utf8')
const MODEL = 'https://huggingface.co/openbmb/MiniCPM5-1B-GGUF/resolve/5385560dd3e232bcc3577fd9442c332cad2facbd/MiniCPM5-1B-Q8_0.gguf'

// GitHub Pages sends gzip even when Brotli or zstd is accepted (curl on netbr3ak.github.io, 2026-12-05).
// The owner's budget (2026-12-05): under the 14,600 bytes of a first flight, 10 segments of 1,460.
test('the page fits 14,599 bytes with gzip, the first flight of a new connection', () => {
  assert.ok(gzipSync(html, { level: 9 }).length <= 14_599)
})

// Canonical, Open Graph and JSON-LD name URLs for crawlers (link previews and search); a
// browser fetches none of them.
test('the page loads nothing but the model', () => {
  assert.doesNotMatch(html, /\ssrc="/)
  assert.deepEqual(html.match(/<link [^>]*>/g).filter(link => !/href="data:|rel="canonical"/.test(link)), [])
  const urls = new Set(html.match(/https?:\/\/[^\s'"`)]+/g))
  const site = 'https://netbr3ak.github.io/llm.wasm/'
  assert.deepEqual([...urls].sort(), [MODEL, site, `${site}og.png`, 'https://schema.org', 'http://www.w3.org/2000/svg'].sort())
})

// build.mjs embeds llm.wasm deflated, in base64: inflated, it must be that exact file.
test('the engine script holds llm.wasm and parses', () => {
  const engine = html.match(/<script type="text\/plain" id="engine">([\s\S]*?)<\/script>/)[1]
  const deflated = Buffer.from(engine.match(/atob\("([A-Za-z0-9+/=]+)"\)/)[1], 'base64')
  assert.deepEqual(inflateRawSync(deflated), readFileSync(new URL('../llm.wasm', import.meta.url)))
  assert.doesNotThrow(() => new Script(engine))
})
