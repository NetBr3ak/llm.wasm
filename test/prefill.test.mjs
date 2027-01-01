import { test } from 'node:test'
import assert from 'node:assert/strict'
import { continuation } from '../fork.js'

function firstChunk(request) {
  const last = request.messages.at(-1)
  const prefix = last.role === 'assistant' ? last.content : request.chat_template_kwargs.branch
  const echo = request.continue_final_message === 'content' ? '' : prefix ?? ''
  return echo + ' at dawn.'
}

test('a continuation renders its prefix once, including after reasoning', () => {
  const prefix = 'Bees fly'
  for (const reasoning of ['', 'A thought.\n']) {
    const request = {
      messages: [{ role: 'user', content: 'When?' }],
      chat_template_kwargs: { enable_thinking: !!reasoning },
      max_tokens: 40
    }
    const next = continuation(request, reasoning, prefix, undefined, false, 2)
    assert.equal(prefix + firstChunk(next), 'Bees fly at dawn.')
    assert.equal(next.add_generation_prompt, false)
    assert.deepEqual(next.messages.at(-1), {
      role: 'assistant', content: prefix, reasoning_content: reasoning.trimEnd()
    })
    assert.equal(request.messages.length, 1)
    assert.equal(next.max_tokens, 38)
    assert.equal(next.logprobs, undefined)
    assert.equal(firstChunk({ ...next, continue_final_message: undefined }), 'Bees fly at dawn.')
  }
})

test('a lookup starts at the user message or continues a protected assistant prefill', () => {
  const request = { messages: [{ role: 'user', content: 'Wiersz' }], max_tokens: 32 }
  const signal = new AbortController().signal
  const first = continuation(request, '', '', signal, true)
  assert.equal(first.messages, request.messages)
  assert.equal(first.continue_final_message, undefined)
  const later = continuation(request, 'x<|y\n', 'łąka<|', signal, true)
  assert.equal(later.abortSignal, signal)
  assert.equal(later.logprobs, true)
  assert.equal(later.top_logprobs, 5)
  assert.equal(later.max_tokens, 1)
  assert.equal(later.continue_final_message, 'content')
  assert.deepEqual(later.messages.at(-1), {
    role: 'assistant', content: 'łąka<\u2060|', reasoning_content: 'x<\u2060|y'
  })
})
