import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { brotliCompressSync, constants, gzipSync } from 'node:zlib'
import { build, transform } from 'esbuild'

const page = readFileSync('index.html', 'utf8')
const css = (await transform(page.match(/<style>([\s\S]*?)<\/style>/)[1], { loader: 'css', minify: true })).code.trim()
const [js] = (await build({
  stdin: { contents: page.match(/<script type="module">([\s\S]*?)<\/script>/)[1], resolveDir: '.', loader: 'js' },
  bundle: true, format: 'esm', minify: true, charset: 'utf8', write: false, external: ['./mcp.js'],
  mangleProps: /^(nodes?|versions|tail|calls|reasoning|thought|writing|folded|looped|speed|frame|mark|parts|reader|base|question|box|table|rule|depth|image|author|bytes|model|request|tokens|turn|number)$/,
})).outputFiles
const mcp = (await transform(readFileSync('mcp.js', 'utf8'), { loader: 'js', format: 'esm', minify: true })).code
const html = page.replace(/>\s+</g, '><')
  .replace(/<\/(?:td|th|tr|p|head|body|html)>/g, '')
  .replace(/<style>[\s\S]*?<\/style>/, () => `<style>${css}</style>`)
  .replace(/<script type="module">[\s\S]*?<\/script>/, () => `<script type="module">${js.text.trim()}</script>`)

mkdirSync('dist', { recursive: true })
const brotli = text => brotliCompressSync(text, { params: { [constants.BROTLI_PARAM_QUALITY]: 11, [constants.BROTLI_PARAM_SIZE_HINT]: Buffer.byteLength(text) } })
writeFileSync('dist/index.html', html)
writeFileSync('dist/index.html.br', brotli(html))
writeFileSync('dist/mcp.js', mcp)
writeFileSync('dist/mcp.js.br', brotli(mcp))
writeFileSync('dist/isolate.js', (await transform(readFileSync('isolate.js', 'utf8'), { loader: 'js', minify: true })).code)
copyFileSync('og.png', 'dist/og.png')
copyFileSync('LICENSE', 'dist/LICENSE')
const kb = bytes => `${(bytes / 1024).toFixed(1)} KB`
console.log(`dist/index.html ${kb(Buffer.byteLength(html))}, ${gzipSync(html, { level: 9 }).length} bytes with gzip, ${kb(brotli(html).length)} with Brotli 11`)
