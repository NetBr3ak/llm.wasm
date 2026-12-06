// Dev server for dist/. COOP and COEP make the page cross origin isolated, so the engine can share its
// memory with more threads. PLAIN=1 leaves them out, like GitHub Pages: then sw.js adds them.
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'

const port = +(process.env.PORT ?? 8080)
const isolation = process.env.PLAIN ? {} : { 'cross-origin-opener-policy': 'same-origin', 'cross-origin-embedder-policy': 'require-corp' }
const FILES = { '/': 'index.html', '/index.html': 'index.html', '/sw.js': 'sw.js', '/mcp.js': 'mcp.js' }

createServer(async (req, res) => {
  const file = FILES[new URL(req.url, 'http://x').pathname]
  if (!file) return res.writeHead(404).end()
  res.writeHead(200, { 'content-type': file.endsWith('.js') ? 'text/javascript' : 'text/html; charset=utf-8', ...isolation })
  res.end(await readFile(new URL(`dist/${file}`, import.meta.url)))
}).listen(port, '127.0.0.1', () => console.log(`http://127.0.0.1:${port}/`))
