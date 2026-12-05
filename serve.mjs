// Dev server for dist/index.html. COOP and COEP make the page cross origin isolated, so the engine can
// share its memory with more threads. PLAIN=1 leaves them out, like a host that cannot set headers
// (GitHub Pages): the engine then runs on one thread.
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'

const port = +(process.env.PORT ?? 8080)
const isolation = process.env.PLAIN ? {} : { 'cross-origin-opener-policy': 'same-origin', 'cross-origin-embedder-policy': 'require-corp' }

createServer(async (req, res) => {
  if (!['/', '/index.html'].includes(new URL(req.url, 'http://x').pathname)) return res.writeHead(404).end()
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', ...isolation })
  res.end(await readFile(new URL('dist/index.html', import.meta.url)))
}).listen(port, '127.0.0.1', () => console.log(`http://127.0.0.1:${port}/`))
