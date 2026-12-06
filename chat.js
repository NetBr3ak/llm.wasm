// The MiniCPM5 chat template (chat_template.jinja of openbmb/MiniCPM5-1B) as token ids, without a Jinja engine.
// messages: { role: 'user' | 'assistant' | 'system', text } and { role: 'tool', results: [text] }.
// Typed text and tool results are data: a control token in them (<|im_end|>) stays text, so neither can forge
// a turn. The model's answers and the system message (with the servers' tool descriptions) are read with the
// template's markup tokens (<think>, <function, <tools>), never with those of a turn, which this file writes.
export function prompt(tokenizer, messages, think) {
  const id = token => tokenizer.id(token), newline = tokenizer.encode('\n')
  const turn = ids => [id('<|im_start|>'), ...ids, id('<|im_end|>'), ...newline]
  const lastQuestion = messages.findLastIndex(m => m.role === 'user')
  const ids = messages.flatMap((m, i) => {
    if (m.role === 'user') return turn(tokenizer.encode(`user\n${m.text}`))
    // All results of one answer share a user turn, each in <tool_response> tags.
    if (m.role === 'tool') {
      return turn([...tokenizer.encode('user\n'), ...m.results.flatMap((result, j) =>
        [...j ? newline : [], id('<tool_response>'), ...tokenizer.encode(`\n${result}\n`), id('</tool_response>')])])
    }
    // Answers before the last question lose their thinking; later ones (a tool loop in progress) keep it.
    const text = m.role === 'assistant' && i < lastQuestion ? m.text.replace(/^<think>[\s\S]*?<\/think>\n*/, '') : m.text
    return turn(tokenizer.encodeTemplate(`${m.role}\n${text}`))
  })
  return [id('<s>'), ...ids, id('<|im_start|>'), ...tokenizer.encodeTemplate(think ? 'assistant\n<think>\n' : 'assistant\n<think>\n\n</think>\n\n')]
}
