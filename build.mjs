// Builds dist/index.html, the whole app in one file: the page with its CSS and script minified, and
// the engine thread bundled with llm.wasm inside (base64). Also writes llm.wasm for the Node tests.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { brotliCompressSync } from 'node:zlib'
import { build, transform } from 'esbuild'
import initWabt from 'wabt'

const wabt = await initWabt()
const features = { simd: true, threads: true, relaxed_simd: true, multi_value: true }
let wasm
try {
  wasm = wabt.parseWat('llm.wat', readFileSync('llm.wat', 'utf8'), features).toBinary({}).buffer
} catch (e) {
  console.error(e.message) // the wabt stack trace would print its whole minified source
  process.exit(1)
}
await WebAssembly.compile(wasm) // V8 validates: the wabt.js validator rejects shared memory (wabt 1.0.39)
writeFileSync('llm.wasm', wasm)

const [engine] = (await build({
  entryPoints: ['worker.js'], bundle: true, format: 'iife', minify: true, write: false,
  define: { WASM: JSON.stringify(Buffer.from(wasm).toString('base64')) },
})).outputFiles
if (/<\/script|<!--/i.test(engine.text)) throw new Error('the engine bundle would end its script element early')

const page = readFileSync('index.html', 'utf8')
const inline = async (pattern, loader) => (await transform(page.match(pattern)[1], { loader, minify: true })).code.trim()
const css = await inline(/<style>([\s\S]*?)<\/style>/, 'css')
const js = await inline(/<script type="module">([\s\S]*?)<\/script>/, 'js')
const html = page.replace(/>\s+</g, '><')
  .replace(/<style>[\s\S]*?<\/style>/, () => `<style>${css}</style>`)
  .replace(/<script type="module">[\s\S]*?<\/script>/, () => `<script type="module">${js}</script>`)
  .replace('<script type="text/plain" id="engine"></script>', () => `<script type="text/plain" id="engine">${engine.text.trim()}</script>`)

mkdirSync('dist', { recursive: true })
writeFileSync('dist/index.html', html)
const kb = bytes => `${(bytes / 1024).toFixed(1)} KB`
console.log(`llm.wasm ${wasm.length} bytes; dist/index.html ${kb(html.length)}, ${kb(brotliCompressSync(html).length)} with Brotli`)
