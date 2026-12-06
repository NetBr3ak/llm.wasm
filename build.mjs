import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { brotliCompressSync, constants, deflateRawSync, gzipSync } from 'node:zlib'
import { build, transform } from 'esbuild'
import { minify } from 'terser'
import initWabt from 'wabt'

const wabt = await initWabt()
const features = { simd: true, threads: true, relaxed_simd: true, multi_value: true }
let wasm
try {
  wasm = wabt.parseWat('llm.wat', readFileSync('llm.wat', 'utf8'), features).toBinary({}).buffer
} catch (e) {
  console.error(e.message)
  process.exit(1)
}
await WebAssembly.compile(wasm)
writeFileSync('llm.wasm', wasm)

const [engine] = (await build({
  entryPoints: ['worker.js'], bundle: true, format: 'esm', minify: true, write: false,
  mangleProps: /^(dim|hidden|layers|heads|kvHeads|headDim|qRows|qkvRows|eps|theta|vocab|kvSlot|attnNorm|ffnNorm|qkv|gate|up|down|rows|cols|hi|lo|embed|outNorm|dest|kv|kq|ks|vq|vs|local|att|ffn|logits|maxima|ctl|stage|tmp|norm|scores|signed|sums|pages|meta|tensors|dims|dataOffset|blocks|gguf|ids|ranks|utf8|userDefined|bpe|kept|offer|chunks|op|barrier|fail|parallel|serve|forward|outputRows|output|normQuant|storeKV|attend|temperature|topK|topP|fast|newline|NONE|ALL|TOP|run|top|id|bytes|encodeTemplate|added|head|start|offset)$/,
  define: { WASM: JSON.stringify(deflateRawSync(wasm, { level: 9 }).toString('base64')) },
})).outputFiles
const terse = async code => (await minify(code, { module: true, ecma: 2022, compress: { passes: 3, hoist_funs: true, inline: 1 }, mangle: { toplevel: true } })).code
const engineCode = await terse(engine.text)
if (/<\/script|<!--/i.test(engineCode)) throw new Error('the engine bundle would end its script element early')

const page = readFileSync('index.html', 'utf8')
const inline = async (pattern, options) => (await transform(page.match(pattern)[1], { minify: true, ...options })).code.trim()
const css = await inline(/<style>([\s\S]*?)<\/style>/, { loader: 'css' })
const [pageBundle] = (await build({
  stdin: { contents: page.match(/<script type="module">([\s\S]*?)<\/script>/)[1], resolveDir: '.', loader: 'js' },
  bundle: true, format: 'esm', minify: true, write: false, external: ['./mcp.js'],
  mangleProps: /^(first|frame|writing)$/,
})).outputFiles
const js = await terse(pageBundle.text)
const mcp = await terse((await transform(readFileSync('mcp.js', 'utf8'), { loader: 'js', format: 'esm', minify: true })).code)
const html = page.replace(/>\s+</g, '><')
  .replace(/<style>[\s\S]*?<\/style>/, () => `<style>${css}</style>`)
  .replace(/<script type="module">[\s\S]*?<\/script>/, () => `<script type="module">${js}</script>`)
  .replace('<script type="text/plain" id="engine"></script>', () => `<script type="text/plain" id="engine">${engineCode}</script>`)

mkdirSync('dist', { recursive: true })
const brotli = text => brotliCompressSync(text, { params: { [constants.BROTLI_PARAM_QUALITY]: 11, [constants.BROTLI_PARAM_SIZE_HINT]: Buffer.byteLength(text) } })
writeFileSync('dist/index.html', html)
writeFileSync('dist/index.html.br', brotli(html))
writeFileSync('dist/mcp.js', mcp)
writeFileSync('dist/mcp.js.br', brotli(mcp))
copyFileSync('og.png', 'dist/og.png')
const kb = bytes => `${(bytes / 1024).toFixed(1)} KB`
console.log(`llm.wasm ${wasm.length} bytes; dist/index.html ${kb(html.length)}, ${kb(gzipSync(html, { level: 9 }).length)} with gzip, ${kb(brotli(html).length)} with Brotli 11`)
