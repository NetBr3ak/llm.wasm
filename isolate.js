addEventListener('install', () => skipWaiting())
addEventListener('fetch', event => {
  if (event.request.mode === 'navigate') event.respondWith(isolated(event.request))
})

async function isolated(request) {
  const response = await fetch(request), { body, status, statusText, headers } = response
  if (response.type === 'opaqueredirect') return response
  const sent = new Headers(headers)
  sent.set('Cross-Origin-Opener-Policy', 'same-origin')
  sent.set('Cross-Origin-Embedder-Policy', 'require-corp')
  return new Response(body, { status, statusText, headers: sent })
}
