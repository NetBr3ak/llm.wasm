// Builds dist/: index.html, the whole app in one file (the page with its CSS and script minified, and
// the engine thread bundled with llm.wasm inside, in base64), and sw.js, which adds the isolation
// headers where the host cannot. Also writes llm.wasm for the Node tests.
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { deflateRawSync, gzipSync } from 'node:zlib'
import { build, transform } from 'esbuild'
import { minify } from 'terser'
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
  entryPoints: ['worker.js'], bundle: true, format: 'esm', minify: true, write: false,
  // Internal property names only: never message fields, wasm exports or names the platform defines.
  mangleProps: /^(dim|hidden|layers|heads|kvHeads|headDim|qRows|qkvRows|eps|theta|vocab|kvSlot|attnNorm|ffnNorm|qkv|gate|up|down|rows|cols|hi|lo|embed|outNorm|dest|kv|kq|ks|vq|vs|local|att|ffn|logits|maxima|ctl|stage|tmp|norm|scores|signed|sums|pages|meta|tensors|dims|dataOffset|blocks|gguf|ids|ranks|utf8|userDefined|bpe|kept|offer|chunks|op|barrier|fail|parallel|serve|forward|outputRows|output|normQuant|storeKV|attend|temperature|topK|topP|fast|newline|NONE|ALL|TOP|run|top|id|bytes|encodeTemplate|added|head|start|offset)$/,
  // Deflated first: in plain base64 gzip finds little of the wasm's repetition (the page was 638 bytes larger).
  define: { WASM: JSON.stringify(deflateRawSync(wasm, { level: 9 }).toString('base64')) },
})).outputFiles
// terser after esbuild: its extra passes took 222 bytes more off the gzipped page (2026-12-06).
const terse = async code => (await minify(code, { module: true, ecma: 2022, compress: { passes: 3, hoist_funs: true, inline: 1 }, mangle: { toplevel: true } })).code
const engineCode = await terse(engine.text)
if (/<\/script|<!--/i.test(engineCode)) throw new Error('the engine bundle would end its script element early')

const page = readFileSync('index.html', 'utf8')
const inline = async (pattern, options) => (await transform(page.match(pattern)[1], { minify: true, ...options })).code.trim()
const css = await inline(/<style>([\s\S]*?)<\/style>/, { loader: 'css' })
// A module's top-level names are its own, so esbuild may shorten them only when told it is one.
// mcp.js stays a file of its own: the page imports it only when a server is first connected.
const [pageBundle] = (await build({
  stdin: { contents: page.match(/<script type="module">([\s\S]*?)<\/script>/)[1], resolveDir: '.', loader: 'js' },
  bundle: true, format: 'esm', minify: true, write: false, external: ['./mcp.js'],
  mangleProps: /^(first|frame|writing)$/, // fields of the answer being written, used nowhere else
})).outputFiles
const js = await terse(pageBundle.text)
const mcp = await terse((await transform(readFileSync('mcp.js', 'utf8'), { loader: 'js', format: 'esm', minify: true })).code)
const html = page.replace(/>\s+</g, '><')
  .replace(/<style>[\s\S]*?<\/style>/, () => `<style>${css}</style>`)
  .replace(/<script type="module">[\s\S]*?<\/script>/, () => `<script type="module">${js}</script>`)
  .replace('<script type="text/plain" id="engine"></script>', () => `<script type="text/plain" id="engine">${engineCode}</script>`)

const sw = (await transform(readFileSync('sw.js', 'utf8'), { loader: 'js', minify: true })).code

mkdirSync('dist', { recursive: true })
writeFileSync('dist/index.html', html)
writeFileSync('dist/sw.js', sw)
writeFileSync('dist/mcp.js', mcp)
copyFileSync('og.png', 'dist/og.png') // the link preview image, never loaded by the page
writeFileSync('dist/.nojekyll', '') // GitHub Pages serves the files as they are
const kb = bytes => `${(bytes / 1024).toFixed(1)} KB`
console.log(`llm.wasm ${wasm.length} bytes; dist/index.html ${kb(html.length)}, ${kb(gzipSync(html, { level: 9 }).length)} with gzip; dist/sw.js ${sw.length} bytes`)
