import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { gzipSync } from 'node:zlib'

const read = file => readFileSync(new URL(`../dist/${file}`, import.meta.url), 'utf8')
const SITE = 'https://netbr3ak.github.io/llm.wasm/'
const pages = { en: read('index.html'), pl: read('pl/index.html') }
const addresses = { en: SITE, pl: `${SITE}pl/` }
const find = (html, pattern) => html.match(pattern)?.[1]

test('the Polish page fits 20,000 bytes with gzip', () => {
  assert.ok(gzipSync(pages.pl, { level: 9 }).length <= 20_000)
})

for (const [lang, html] of Object.entries(pages)) {
  test(`the ${lang} page names its own language and address in the HTML`, () => {
    assert.equal(find(html, /<html lang="([^"]+)"/), lang)
    assert.equal(find(html, /og:locale" content="([^"]+)"/), { en: 'en_US', pl: 'pl_PL' }[lang])
    assert.equal(find(html, /og:site_name" content="([^"]+)"/), 'llm.wasm')
    assert.equal(find(html, /rel="canonical" href="([^"]+)"/), addresses[lang])
    assert.equal(find(html, /og:url" content="([^"]+)"/), addresses[lang])
    for (const [other, address] of Object.entries({ ...addresses, 'x-default': SITE })) {
      assert.ok(html.includes(`<link rel="alternate" hreflang="${other}" href="${address}">`), other)
    }
    const data = JSON.parse(find(html, /<script type="application\/ld\+json">(.*?)<\/script>/))
    assert.equal(data.url, addresses[lang])
    assert.equal(data.inLanguage, lang)
    assert.equal(data.description, find(html, /name="description" content="([^"]+)"/))
    assert.equal(find(html, /<title>([^<]+)/), find(html, /og:title" content="([^"]+)"/))
  })

  test(`the ${lang} page has one H1 and no text left to translate`, () => {
    assert.equal(html.match(/<h1/g).length, 1)
    assert.doesNotMatch(html, /data-pl|Q4_0</)
  })
}

test('each page carries only its own texts', () => {
  assert.ok(pages.en.includes('Check your connection.') && !pages.en.includes('Sprawdź połączenie'))
  assert.ok(pages.pl.includes('Sprawdź połączenie') && !pages.pl.includes('Check your connection.'))
})

test('the language switch is a link, and the Polish page finds the shared files one folder up', () => {
  assert.match(pages.en, /<a id="lang" href="pl\/" hreflang="pl"/)
  assert.match(pages.pl, /<base href="\.\.\/">.*<a id="lang" href="\.\/" hreflang="en"/s)
  assert.doesNotMatch(pages.pl, /import\(["'`]\.\//)
})

test('one-letter Polish words hold on to the next word', () => {
  const visible = pages.pl.replace(/<(script|style)[\s\S]*?<\/\1>/g, '').replace(/<[^>]+>/g, '\n')
  assert.doesNotMatch(visible, /(?<![\p{L}\d])[aiouwz] /iu)
})
