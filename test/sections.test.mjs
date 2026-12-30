import { test } from 'node:test'
import assert from 'node:assert/strict'
import { sections } from '../history.js'

test('text without a table or a separator stays one part', () => {
  const text = 'Use a | b here.\n\n- one\n- - two\n***bold***\n-- and __init__\n5 - 3 - 1'
  assert.deepEqual(sections(`\n${text}\n\n`), [text])
})

test('three or more equal marks alone on a line are a separator', () => {
  for (const line of ['---', '***', '___', '* * *', '- - -', '_ _ _ _', ' *  * * ']) {
    assert.deepEqual(sections(`Night.\n\n${line}\n\nMorning.`), ['Night.', { rule: true }, 'Morning.'], line)
  }
  for (const line of ['* *', '--', '* - *', '- - - x']) assert.deepEqual(sections(line), [line])
})

test('the columns of a table line up', () => {
  assert.deepEqual(sections('Prices:\n| Phone | Price |\n|:--|--:|\n| Alpha 2 | 90 |\n| B | a \\| b | extra |\n| C |\n\nDone | here.'), [
    'Prices:',
    { table: 'Phone   | Price  |\n--------|--------|------\nAlpha 2 | 90     |\nB       | a \\| b | extra\nC       |        |' },
    'Done | here.',
  ])
})

test('a table without outer lines is a table, and a header alone is not yet one', () => {
  assert.deepEqual(sections('Name | Age\n---|---\nEwa | 30'), [{ table: 'Name | Age\n-----|----\nEwa  | 30' }])
  assert.deepEqual(sections('| Name | Age |'), ['| Name | Age |'])
})
