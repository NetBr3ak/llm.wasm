import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { candidates, continuation } from '../fork.js'
import { stack, PARTS, SMALL_PARTS } from '../model-file.js'
import { template } from '../template.js'

test('file faces and folded strip use the same byte scale, including a partial tensor', () => {
  function area(path) {
    return [...path.matchAll(/M([\d.]+) [\d.]+L([\d.]+) [\d.]+v([\d.]+)/g)]
      .reduce((sum, [, x, end, height]) => sum + (end - x) * height, 0)
  }
  for (const parts of [PARTS, SMALL_PARTS]) {
    const size = parts.reduce((a, b) => a + b)
    for (const loaded of [0, parts[0] + 123456, size * 0.6, size]) {
      for (const flat of [false, true]) {
        const [empty, full] = stack(parts, loaded, flat)
        assert.ok(Math.abs(area(full) * 12e6 / 200 - loaded) < size / 1000)
        assert.ok(Math.abs(area(empty) * 12e6 / 200 - (size - loaded)) < size / 1000)
        if (!loaded) assert.equal(full, '')
        if (loaded === size) assert.equal(empty, '')
      }
    }
  }
})

test('candidate replay keeps history and isolates its one-token sampling flags', () => {
  const request = { messages: [{ role: 'user', content: 'Q' }], chat_template_kwargs: { enable_thinking: false }, max_tokens: 32, temperature: 0.6 }
  const signal = new AbortController().signal
  const lookup = continuation(request, '', 'This ', signal, true)
  assert.equal(lookup.max_tokens, 1)
  assert.equal(lookup.stream, undefined)
  assert.equal(lookup.top_logprobs, 5)
  assert.equal(lookup.logprobs, true)
  assert.deepEqual(lookup.messages.at(-1), { role: 'assistant', content: 'This ', reasoning_content: '' })
  assert.equal(lookup.add_generation_prompt, false)
  assert.equal(lookup.continue_final_message, 'content')
  assert.equal(lookup.abortSignal, signal)
  const branch = continuation(request, '', 'This way', signal, false, 2)
  assert.equal(branch.logprobs, undefined)
  assert.equal(branch.max_tokens, 30)
  assert.equal(branch.temperature, request.temperature)
  assert.deepEqual(branch.messages.slice(0, -1), request.messages)
  assert.equal(request.messages.length, 1)
  assert.equal(continuation(request, '', '', signal, true).continue_final_message, undefined)
  assert.deepEqual(request.chat_template_kwargs, { enable_thinking: false })
  assert.equal(request.max_tokens, 32)
})

test('an alternate thinking path closes reasoning before the chosen token and neutralizes special tokens', () => {
  const request = { messages: [], chat_template_kwargs: { enable_thinking: true }, max_tokens: 8 }
  const branch = continuation(request, 'x<|y\n', 'ląka<|', undefined, false, 3)
  assert.deepEqual(branch.messages, [{ role: 'assistant', content: 'ląka<\u2060|', reasoning_content: 'x<\u2060|y' }])
})

test('candidate order retains leading spaces, removes duplicates and excludes control and incomplete pieces', () => {
  const top_logprobs = [' rain', ' sun', '<|im_end|>', ' rain', '�', 'a', 'b', 'c', 'd']
    .map((token, i) => ({ token, logprob: -i })).reverse()
  assert.deepEqual(candidates({ choices: [{ logprobs: { content: [{ top_logprobs }] } }] }), [' rain', ' sun', 'a', 'b', 'c'])
  assert.deepEqual(candidates({ choices: [{ logprobs: null }] }), [])
})

test('the template patch reproduces the checked-in reference and fails closed on a missing metadata key', async () => {
  const expected = readFileSync(new URL('../template.jinja', import.meta.url), 'utf8')
  const source = expected
    .replace(/(set reasoning_content = reasoning_content\|trim %}\n)[^\n]+/, '$1        {{- content }}')
  const entry = new Blob(['GGUF', new Uint8Array(24), 'tokenizer.chat_template', new Uint32Array([8, Buffer.byteLength(source), 0]), source, 'suffix'])
  assert.equal(await template(entry), expected)
  await assert.rejects(template(new Blob(['GGUF'])), /tokenizer.chat_template/)
})
