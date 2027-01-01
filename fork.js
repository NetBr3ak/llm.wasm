import { neutral } from './history.js'

export function continuation(request, reasoning, prefix, abortSignal, lookup, count = 0) {
  return {
    ...request, abortSignal,
    ...((prefix || reasoning) && {
      messages: [...request.messages, { role: 'assistant', content: neutral(prefix), reasoning_content: neutral(reasoning.replace(/\n$/, '')) }],
      add_generation_prompt: false, continue_final_message: 'content'
    }),
    max_tokens: lookup ? 1 : Math.max(1, request.max_tokens - count),
    ...(lookup && { logprobs: true, top_logprobs: 5 })
  }
}

export function candidates(result) {
  const list = result.choices[0]?.logprobs?.content?.[0]?.top_logprobs ?? []
  return [...new Set(list.slice().sort((a,b) => b.logprob - a.logprob).map(t => t.token).filter(t => t && !/�|<\||^byte:/.test(t)))].slice(0, 5)
}
