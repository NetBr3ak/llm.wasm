// Builds dist/: index.html, the whole app in one file (the page with its CSS and script minified, and
// the engine thread bundled with llm.wasm inside, in base64), and sw.js, which adds the isolation
// headers where the host cannot. Also writes llm.wasm for the Node tests.
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { deflateRawSync, gzipSync } from 'node:zlib'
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
  // Deflated first: in plain base64 gzip finds little of the wasm's repetition (the page was 638 bytes larger).
  define: { WASM: JSON.stringify(deflateRawSync(wasm, { level: 9 }).toString('base64')) },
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

const sw = (await transform(readFileSync('sw.js', 'utf8'), { loader: 'js', minify: true })).code

mkdirSync('dist', { recursive: true })
writeFileSync('dist/index.html', html)
writeFileSync('dist/sw.js', sw)
copyFileSync('og.png', 'dist/og.png') // the link preview image, never loaded by the page
writeFileSync('dist/.nojekyll', '') // GitHub Pages serves the files as they are
const kb = bytes => `${(bytes / 1024).toFixed(1)} KB`
console.log(`llm.wasm ${wasm.length} bytes; dist/index.html ${kb(html.length)}, ${kb(gzipSync(html, { level: 9 }).length)} with gzip; dist/sw.js ${sw.length} bytes`)
