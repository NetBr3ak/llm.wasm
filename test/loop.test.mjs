import { test } from 'node:test'
import assert from 'node:assert/strict'
import { looping } from '../history.js'

const kompas = "st.\n\nKompas jest.\n\nKompas jest.\n\nKompas jest.\n\nKompas jest.\n\nKompas jest.\n\nKompas jest.\n\nKompas jest.\n\nKompas jest.\n\nKompas jest.\n\nKompas jest.\n\nKompas jest.\n\nKompas jest.\n\nKompas jest.\n\nKompas jest.\n\nKompas jest.\n\nKompas jest.\n\nKompas jest.\n\nKompas jest.\n\nKompas jest.\n\nKompas jest.\n\nKompas jest.\n\nKompas jest.\n\nKompas jest.\n\nKompas jest.\n\nKompas jest.\n\nKompas jest.\n\nKompas jest.\n\nKompas jest.\n\nKom"
const wtedy = "dy t\n\nWtedy t\n\nWtedy t\n\nWtedy t\n\nWtedy t\n\nWtedy t\n\nWtedy t\n\nWtedy t\n\nWtedy t\n\nWtedy t\n\nWtedy t\n\nWtedy t\n\nWtedy t\n\nWtedy t\n\nWtedy t\n\nWtedy t\n\nWtedy t\n\nWtedy t\n\nWtedy t\n\nWtedy t\n\nWtedy t\n\nWtedy t\n\nWtedy t\n\nWtedy t\n\nWtedy t\n\nWtedy t\n\nWtedy t\n\nWtedy t\n\nWtedy t\n\nWtedy t\n\nWtedy t\n\nWtedy t\n\nWtedy t\n\nWtedy t\n\nWtedy t\n\nWtedy t\n\nWtedy t\n\nWtedy t\n\nWtedy t\n\nWtedy t\n\nWtedy t\n\nWtedy t\n\nWtedy t\n\nWtedy t\n\nWtedy t\n\nWtedy t\n\nWtedy t\n\nWtedy t\n\nWtedy t\n\nWtedy t\n\nWtedy t\n\nWtedy t\n\nWtedy t\n\nWtedy t\n\nWtedy t\n\nWtedy t\n\nWtedy t\n\nWtedy t\n\nWtedy t\n\nWtedy t\n\nWtedy t\n\nWtedy t\n\nWtedy t\n\nWtedy t\n\nWtedy t\n\nWtedy t\n\nWtedy t\n\nWtedy t\n\nWtedy t\n\nWtedy t\n\nWtedy t\n\nWtedy t\n\nWtedy t\n\nWtedy t\n\nWtedy t\n\nWtedy t\n\nWtedy t\n\nWtedy t\n\nW"

test('a story that repeats one short line is cut after its first copy', () => {
  const text = 'Mama spojrzała na kompas. ' + kompas
  assert.equal(looping(kompas), 14)
  assert.equal(text.slice(0, looping(text)), 'Mama spojrzała na kompas. st.\n\nKompas je')
})

test('a story that collapses into one word and a break is cut', () => {
  assert.equal(looping(wtedy), 9)
})

test('one word repeated is cut after the shortest unit of 6 or more characters', () => {
  const text = 'Wtedy ' + 'tam '.repeat(40)
  assert.equal(text.slice(0, looping(text)), 'Wtedy tam tam')
})

test('a six-column markdown table is not a loop', () => {
  assert.equal(looping("| Dzień | Rano | Południe | Wieczór | Noc | Uwagi |\n|---|---|---|---|---|---|\n| Poniedziałek | bieg | obiad | czytanie | sen | - |\n| Wtorek | basen | obiad | kino | sen | - |\n| Środa | bieg | praca | spacer | sen | - |\n| Czwartek | odpoczynek | praca | koncert | sen | - |"), 0)
})

test('ordinary Polish prose is not a loop', () => {
  assert.equal(looping("Kraków leży nad Wisłą i przez kilka wieków był stolicą Polski. Na wzgórzu wawelskim stoi zamek królewski i katedra, w której koronowano królów. Rynek Główny jest jednym z największych średniowiecznych placów w Europie, a Sukiennice stoją na nim od XIV wieku. Miasto ma też najstarszy uniwersytet w kraju."), 0)
})

test('a code block with a few closing braces is not a loop', () => {
  assert.equal(looping("```js\nfunction walk(tree) {\n  for (const node of tree) {\n    if (node.children) {\n      for (const child of node.children) {\n        visit(child)\n      }\n    }\n  }\n}\n```"), 0)
})

test('a repeat shorter than 120 characters or than 4 copies is not a loop', () => {
  assert.equal(looping('Tak.\n'.repeat(23)), 0)
  assert.equal(looping('To jest jedno zdanie, które wraca trzy razy pod rząd. '.repeat(3)), 0)
})
