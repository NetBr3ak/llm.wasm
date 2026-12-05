// GitHub Pages cannot send headers. This service worker adds COOP and COEP to the page, which makes it
// cross origin isolated, so the engine can share its memory with more threads. index.html registers
// it on the first visit and reloads once.
const isolate = response => {
  if (!response.ok) return response // a redirect or an error page needs no isolation
  const headers = new Headers(response.headers)
  headers.set('cross-origin-opener-policy', 'same-origin')
  headers.set('cross-origin-embedder-policy', 'require-corp')
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers })
}

onfetch = e => {
  if (e.request.mode === 'navigate') e.respondWith(fetch(e.request).then(isolate))
}
