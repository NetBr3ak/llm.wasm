export async function template(file) {
  const key = 'tokenizer.chat_template'
  const bytes = await file.slice(0, 11e6).arrayBuffer()
  const at = new TextDecoder('latin1').decode(bytes).indexOf(key)
  if (at < 0) throw Error(key)
  const length = at + key.length + 4
  const size = new DataView(bytes).getUint32(length, true)
  const original = new TextDecoder().decode(new Uint8Array(bytes, length + 8, size))
  const start = original.indexOf('{%- set reasoning_content = reasoning_content|trim %}')
  const end = original.indexOf('{%- if message.tool_calls', start)
  if (start < 0 || end < 0) throw Error(key)
  return original.slice(0, start) + String.raw`{%- set reasoning_content = reasoning_content|trim %}
        {{- '<|im_start|>' + message.role + '\n<think>\n' + reasoning_content + '\n</think>\n\n' + content }}
        ` + original.slice(end)
}
