addEventListener('install', () => skipWaiting())
addEventListener('fetch', event => {
  if (event.request.mode === 'navigate') event.respondWith(isolated(event.request))
})

async function isolated(request) {
  const { body, status, statusText, headers } = await fetch(request)
  const sent = new Headers(headers)
  sent.set('Cross-Origin-Opener-Policy', 'same-origin')
  sent.set('Cross-Origin-Embedder-Policy', 'require-corp')
  return new Response(body, { status, statusText, headers: sent })
}
