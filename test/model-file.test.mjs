import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { PARTS, SMALL_PARTS, WIDTH, lines } from '../model-file.js'

const bytes = Number(readFileSync(new URL('../index.html', import.meta.url), 'utf8').match(/MODEL_BYTES = ([\d_]+)/)[1].replaceAll('_', ''))
const width = path => [...path.matchAll(/h([\d.]+)/g)].reduce((sum, [, w]) => sum + Number(w), 0)

test('the parts of the picture add up to the model file', () => {
  assert.equal(PARTS.reduce((sum, part) => sum + part), bytes)
})

test('the filled share of the picture is the share of the bytes', () => {
  assert.equal(lines(24, 0).here, '')
  assert.equal(lines(24, bytes).missing, '')
  const { here, missing } = lines(24, bytes / 4)
  assert.ok(Math.abs(width(here) / (width(here) + width(missing)) - 0.25) < 0.02)
  assert.ok(width(here) + width(missing) <= 24 * WIDTH)
})

test('the parts of the smaller model add up to its size on the page', () => {
  const page = readFileSync(new URL('../index.html', import.meta.url), 'utf8')
  const small = Number(page.match(/SMALL_MODEL, bytes: ([\d_]+)/)[1].replaceAll('_', ''))
  assert.equal(SMALL_PARTS.reduce((sum, part) => sum + part), small)
  assert.equal(lines(24, small, SMALL_PARTS).missing, '')
})
