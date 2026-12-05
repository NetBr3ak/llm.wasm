// The page: checks the browser, drives worker.js, and renders the conversation as it streams.
const $ = id => document.getElementById(id)
const [scroll, log, intro, input, send, status, think, clear, load, progress, alert] =
  ['scroll', 'log', 'intro', 'input', 'send', 'status', 'think', 'clear', 'load', 'progress', 'alert'].map($)

const messages = [] // { role, text }, the whole conversation the worker sees
let worker, stop, context, answer // answer: the reply being written, see startAnswer()

const el = (tag, text, className) => Object.assign(document.createElement(tag), { textContent: text ?? '', className: className ?? '' })
const seconds = ms => `${(ms / 1000).toFixed(1)} s`
const rate = (tokens, ms) => `${(tokens / ms * 1000).toFixed(1)} tokens/s`

function fail(title, text) {
  alert.replaceChildren(el('strong', `${title} `), text)
  alert.hidden = false
  progress.hidden = true
  load.disabled = true
}

// Inline marks: **bold**, `code` and # headings; everything else stays plain text.
function prose(text) {
  const block = el('div', '', 'prose')
  text.split(/(\*\*[^*\n]+\*\*|`[^`\n]+`|^#{1,6} [^\n]*)/m).forEach((part, i) => {
    if (i % 2 === 0) return block.append(part)
    if (part.startsWith('`')) return block.append(el('code', part.slice(1, -1)))
    block.append(el('strong', part.startsWith('#') ? part.replace(/^#+ /, '') : part.slice(2, -2)))
  })
  return block
}

// Code fences become pre blocks; an unclosed fence (still streaming) runs to the end.
function blocks(text) {
  return text.split(/```[^\n]*\n?/).flatMap((part, i) => {
    if (i % 2) return [Object.assign(el('pre', part.replace(/\n$/, '')), { tabIndex: 0 })] // keyboard users scroll it
    const plain = part.replace(/^\n+|\n+$/g, '')
    return plain ? [prose(plain)] : []
  })
}

function render() {
  const { text, thought, body, writing } = answer
  const stick = scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight < 48
  const open = /^\s*<think>/.exec(text), close = text.indexOf('</think>')
  thought.hidden = !open
  if (open) thought.lastChild.textContent = text.slice(open[0].length, close < 0 ? undefined : close).trim()
  if (close >= 0 && !answer.folded) { answer.folded = true; thought.open = false } // the reply has started
  const reply = open ? (close < 0 ? '' : text.slice(close + 8).trimStart()) : text
  body.replaceChildren(...blocks(reply))
  if (writing) (body.lastChild ?? body).append(el('span', '', 'caret'))
  if (stick) scroll.scrollTop = scroll.scrollHeight
  answer.frame = 0
}

function startAnswer() {
  const node = el('article', '', 'answer'), thought = el('details', '', 'thought'), body = el('div')
  thought.open = true
  thought.append(el('summary', 'Thinking'), el('div'))
  node.append(thought, body)
  log.append(node)
  answer = { text: '', thought, body, writing: true, folded: false, tokens: 0, first: 0, frame: 0 }
  render()
}

function setBusy(busy) {
  log.setAttribute('aria-busy', busy)
  send.textContent = busy ? 'Stop' : 'Send'
  think.disabled = clear.disabled = busy
  input.focus()
}

function submit() {
  if (answer?.writing) return Atomics.store(stop, 0, 1)
  const text = input.value.trim()
  if (!text) return
  intro.remove()
  input.value = ''
  messages.push({ role: 'user', text })
  log.append(el('p', text, 'question'))
  startAnswer()
  setBusy(true)
  status.textContent = 'Reading your message'
  Atomics.store(stop, 0, 0)
  worker.postMessage({ type: 'chat', messages, think: think.checked })
}

const handlers = {
  hello({ cached }) {
    load.disabled = false
    if (cached) start()
  },
  progress({ loaded, total }) {
    if (!total) { // no content-length header
      status.textContent = `${Math.round(loaded / 1e6)} MB`
      return
    }
    progress.value = loaded / total
    status.textContent = `${Math.round(loaded / 1e6)} of ${Math.round(total / 1e6)} MB`
  },
  ready({ threads, ms, cached, context: size }) {
    context = size
    progress.hidden = true
    $('start').remove()
    input.disabled = send.disabled = false
    input.focus()
    status.textContent = `Ready in ${seconds(ms)} on ${threads} threads${cached ? ', loaded from this browser' : ''}.`
  },
  note({ text }) { status.textContent = text },
  error({ text }) {
    if (!answer) return fail('The model did not load.', text)
    answer.writing = false
    render()
    setBusy(false)
    status.textContent = `Error: ${text}`
  },
  token({ text }) {
    answer.tokens++
    answer.first ||= performance.now()
    answer.text += text
    answer.frame ||= requestAnimationFrame(() => {
      render()
      const ms = performance.now() - answer.first
      if (ms > 200) status.textContent = `Writing at ${rate(answer.tokens - 1, ms)}`
    })
  },
  done({ prefill, decode, context: used }) {
    cancelAnimationFrame(answer.frame)
    answer.writing = false
    render()
    messages.push({ role: 'assistant', text: answer.text })
    setBusy(false)
    status.textContent = `Read ${prefill.tokens} tokens in ${seconds(prefill.ms)}, wrote ${decode.tokens} at ${rate(decode.tokens, decode.ms)}. Context: ${used} of ${context} tokens.`
  },
}

function start() {
  load.disabled = true
  progress.hidden = false
  status.textContent = 'Loading the model'
  worker.postMessage({ type: 'load', stop: stop.buffer, threads: Math.max(1, navigator.hardwareConcurrency >> 1) })
}

$('composer').addEventListener('submit', e => { e.preventDefault(); submit() })
input.addEventListener('keydown', e => {
  if (e.key !== 'Enter' || e.shiftKey || e.isComposing) return
  e.preventDefault()
  if (!answer?.writing) submit() // Enter never stops an answer; the Stop button and Escape do
})
addEventListener('keydown', e => { if (e.key === 'Escape' && answer?.writing) Atomics.store(stop, 0, 1) })
load.addEventListener('click', start)
clear.addEventListener('click', () => {
  messages.length = 0
  log.replaceChildren()
  answer = undefined
  status.textContent = 'New chat.'
  input.focus()
})

// The engine needs shared memory (a cross-origin isolated page) and relaxed SIMD; check both first.
const wasm = await fetch('llm.wasm').then(r => r.arrayBuffer())
if (!crossOriginIsolated) fail('This browser cannot run the model.', 'The page is not cross-origin isolated, so it cannot share memory between threads.')
else if (!WebAssembly.validate(wasm)) fail('This browser cannot run the model.', 'It lacks WebAssembly relaxed SIMD. Use Chrome or Edge 114 or newer, or Firefox 145 or newer, on a computer.')
else {
  stop = new Int32Array(new SharedArrayBuffer(4))
  worker = new Worker('worker.js', { type: 'module' })
  worker.onmessage = ({ data }) => handlers[data.type](data)
  worker.onerror = e => handlers.error({ text: e.message })
}
