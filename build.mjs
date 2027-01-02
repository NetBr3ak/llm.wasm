import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { brotliCompressSync, constants, gzipSync } from 'node:zlib'
import { build, transform } from 'esbuild'

const source = readFileSync('index.html', 'utf8')
const css = (await transform(source.match(/<style>([\s\S]*?)<\/style>/)[1], { loader: 'css', minify: true })).code.trim()
const glue = text => text.replace(/(?<![\p{L}\d])([aiouwz]) /giu, '$1\u00a0').replace(/(\d) (?=[GM]B|Mbit)/g, '$1\u00a0')

function script(polish) {
  const code = source.match(/<script type="module">([\s\S]*?)<\/script>/)[1]
    .replace(/\bL\('([^']*)','([^']*)'\)/g, (_, en, pl) => `'${polish ? glue(pl) : en}'`)
  if (/\bL\(/.test(code)) throw Error('L takes two plain strings')
  return build({
    stdin: { contents: code, resolveDir: '.', loader: 'js' },
    bundle: true, format: 'esm', minify: true, charset: 'utf8', write: false, external: ['./mcp.js'],
    mangleProps: /^(nodes?|versions|tail|calls|reasoning|thought|writing|folded|looped|speed|frame|mark|parts|reader|base|question|box|table|rule|depth|image|author|bytes|model|request|tokens|turn|number)$/,
  })
}

function polished(page) {
  const html = page
    .replace('<html lang="en">', '<html lang="pl">')
    .replace('<meta charset="utf-8">', '$&<base href="../">')
    .replace(/<a id="lang".*?<\/a>/, '<a id="lang" href="./" hreflang="en" lang="en" aria-label="EN English">EN</a>')
    .replace(/<((?:meta|link)[^>]* (?:content|href)=)"[^"]*" data-pl="([^"]*)"/g, (_, tag, text) => `<${tag}"${glue(text)}"`)
    .replace(/<([^>]*) data-pl="([^"]*)"([^>]*)>[^<]*/g, (_, before, text, after) => `<${before}${after}>${glue(text)}`)
  const url = html.match(/rel="canonical" href="([^"]*)"/)[1], description = html.match(/name="description" content="([^"]*)"/)[1]
  return html.replace(/(ld\+json">)(.*?)(?=<\/script>)/, (_, tag, data) => tag + JSON.stringify({ ...JSON.parse(data), url, description, inLanguage: 'pl' }))
}

const brotli = text => brotliCompressSync(text, { params: { [constants.BROTLI_PARAM_QUALITY]: 11, [constants.BROTLI_PARAM_SIZE_HINT]: Buffer.byteLength(text) } })
const kb = bytes => `${(bytes / 1024).toFixed(1)} KB`

mkdirSync('dist/pl', { recursive: true })
for (const [file, polish] of [['dist/index.html', false], ['dist/pl/index.html', true]]) {
  const js = (await script(polish)).outputFiles[0].text.trim()
  const html = (polish ? polished(source) : source.replace(/ data-pl="[^"]*"/g, '')).replace(/>\s+</g, '><')
    .replace(/<\/(?:td|th|tr|p|head|body|html)>/g, '')
    .replace(/<style>[\s\S]*?<\/style>/, () => `<style>${css}</style>`)
    .replace(/<script type="module">[\s\S]*?<\/script>/, () => `<script type="module">${js}</script>`)
  writeFileSync(file, html)
  writeFileSync(`${file}.br`, brotli(html))
  console.log(`${file} ${kb(Buffer.byteLength(html))}, ${gzipSync(html, { level: 9 }).length} bytes with gzip, ${kb(brotli(html).length)} with Brotli 11`)
}

const tools = readFileSync('mcp.js', 'utf8').replace(/\bL\('([^']*)','([^']*)'\)/g, (_, en, pl) => `L('${en}','${glue(pl)}')`)
const mcp = (await transform(tools, { loader: 'js', format: 'esm', minify: true, charset: 'utf8' })).code
writeFileSync('dist/mcp.js', mcp)
writeFileSync('dist/mcp.js.br', brotli(mcp))
writeFileSync('dist/isolate.js', (await transform(readFileSync('isolate.js', 'utf8'), { loader: 'js', minify: true })).code)
for (const file of ['og.png', 'og-pl.png', 'LICENSE']) copyFileSync(file, `dist/${file}`)
