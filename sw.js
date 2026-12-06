const isolate = response => {
  if (!response.ok) return response
  const headers = new Headers(response.headers)
  headers.set('cross-origin-opener-policy', 'same-origin')
  headers.set('cross-origin-embedder-policy', 'require-corp')
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers })
}

onfetch = e => {
  if (e.request.mode === 'navigate') e.respondWith(fetch(e.request).then(isolate))
}
