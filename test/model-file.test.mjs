import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { PARTS, SMALL_PARTS, stack } from '../model-file.js'

const page = readFileSync(new URL('../index.html', import.meta.url), 'utf8')
const size = pattern => Number(page.match(pattern)[1].replaceAll('_', ''))
const bytes = size(/MODEL_BYTES = ([\d_]+)/), small = size(/SMALL_MODEL, bytes: ([\d_]+)/)
const area = path => [...path.matchAll(/M([\d.]+) [\d.]+L([\d.]+) [\d.]+v([\d.]+)/g)]
  .reduce((sum, [, x, end, height]) => sum + (end - x) * height, 0)

test('the parts of the picture add up to the model file', () => {
  assert.equal(PARTS.reduce((sum, part) => sum + part), bytes)
})

test('the filled share of the picture is the share of the bytes', () => {
  for (const [parts, total] of [[PARTS, bytes], [SMALL_PARTS, small]]) {
    assert.equal(stack(parts, 0)[1], '')
    assert.equal(stack(parts, total)[0], '')
    for (const share of [0.1, 0.25, 0.9]) {
      const [missing, here] = stack(parts, total * share).map(area)
      assert.ok(Math.abs(here / (here + missing) - share) < 0.002)
    }
  }
})

test('the parts of the smaller model add up to its size on the page', () => {
  assert.equal(SMALL_PARTS.reduce((sum, part) => sum + part), small)
})
