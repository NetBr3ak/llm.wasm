import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const html = readFileSync(new URL('../dist/index.html', import.meta.url), 'utf8')
const body = html.slice(html.indexOf('<body'))
const find = pattern => html.match(pattern)?.[1]

function luminance(hex) {
  const full = hex.length === 4 ? hex.replace(/[0-9a-f]/gi, '$&$&') : hex
  const [r, g, b] = [1, 3, 5].map(at => parseInt(full.slice(at, at + 2), 16) / 255).map(c => c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

function contrast(one, other) {
  const [low, high] = [luminance(one), luminance(other)].sort((a, b) => a - b)
  return (high + 0.05) / (low + 0.05)
}

test('every address of the page points at one site', () => {
  const site = find(/rel="canonical" href="([^"]+)"/)
  assert.equal(find(/og:url" content="([^"]+)"/), site)
  assert.equal(find(/og:image" content="([^"]+)"/), `${site}og.png`)
  assert.equal(JSON.parse(find(/<script type="application\/ld\+json">(.*?)<\/script>/)).url, site)
})

test('the first screen says what a person can do before it names a size', () => {
  const promise = body.indexOf('It downloads once and answers on your device')
  assert.ok(promise > 0)
  assert.ok(promise < body.search(/\d [GM]B/))
})

test('the button names the real size of the model', () => {
  const bytes = Number(readFileSync(new URL('../index.html', import.meta.url), 'utf8').match(/MODEL_BYTES = ([\d_]+)/)[1].replaceAll('_', ''))
  assert.match(body, new RegExp(`<button id="load" disabled>Download Qwen3.5-4B, ${(bytes / 1e9).toFixed(2)}&nbsp;GB</button>`))
})

test('text keeps 4.5:1 and controls keep 3:1 in both themes', () => {
  const color = name => find(new RegExp(`--${name}: ?light-dark\\(([^)]+)\\)`)).split(/, ?/)
  for (const [front, back, least] of [
    ['ink', 'slab', 4.5], ['ink', 'sunken', 4.5], ['muted', 'slab', 4.5], ['muted', 'sunken', 4.5], ['on', 'accent', 4.5], ['accent', 'slab', 3], ['accent', 'sunken', 3],
  ]) {
    for (const theme of [0, 1]) {
      const ratio = contrast(color(front)[theme], color(back)[theme])
      assert.ok(ratio >= least, `${front} on ${back}, theme ${theme}: ${ratio.toFixed(2)}`)
    }
  }
})

test('every motion asks the system first', () => {
  assert.doesNotMatch(html, /<canvas|@keyframes|startViewTransition|animation:|transition:/)
  const source = readFileSync(new URL('../index.html', import.meta.url), 'utf8').split('\n')
  assert.ok(source.some(line => line.includes("reduced = matchMedia('(prefers-reduced-motion)')")))
  const moves = source.filter(line => line.includes('.animate('))
  assert.equal(moves.length, 1)
  assert.match(moves[0], /!reduced\.matches/)
  for (const line of source.filter(line => /\bscale:/.test(line))) assert.match(line, /prefers-reduced-motion:no-preference/)
})

test('the stored choices carry the name of the page, because the whole host shares one storage', () => {
  const uses = html.match(/localStorage[^;,})]*/g)
  assert.ok(uses.length >= 2)
  for (const use of uses) assert.match(use, /^localStorage\[["'`]llm:/)
})
