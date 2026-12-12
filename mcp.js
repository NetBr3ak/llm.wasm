const VERSION = '2025-11-25'
export const servers = []
export const tools = () => servers.flatMap(server => server.tools)
const RESULT_CHARS = 4000
const TOOLS_CHARS = 8000
const PAGES = 20
const ARGUMENT_CHARS = 120
let lastId = 0

async function rpc(server, method, params, signal) {
  const id = method.startsWith('notifications/') ? undefined : ++lastId
  const response = await fetch(server.url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json', Accept: 'application/json, text/event-stream',
      ...server.version && { 'MCP-Protocol-Version': server.version }, ...server.session && { 'Mcp-Session-Id': server.session },
    },
    body: JSON.stringify({ jsonrpc: '2.0', id, method, params }),
    signal,
  })
  if (!response.ok) throw Object.assign(new Error(`${method}: HTTP ${response.status}`), { status: response.status })
  server.session ??= response.headers.get('Mcp-Session-Id') ?? undefined
  if (id === undefined) return
  const reply = response.headers.get('Content-Type')?.startsWith('text/event-stream')
    ? await fromEvents(response.body, id)
    : await response.json()
  if (reply.error) throw new Error(`${method}: ${reply.error.message}`)
  return reply.result
}

async function fromEvents(body, id) {
  let text = ''
  for await (const chunk of body.pipeThrough(new TextDecoderStream())) {
    text += chunk
    const events = text.split(/\r?\n\r?\n/)
    text = events.pop()
    for (const event of events) {
      const data = event.split(/\r?\n/).filter(line => line.startsWith('data:')).map(line => line.slice(5).trimStart()).join('\n')
      const message = data && JSON.parse(data)
      if (message?.id === id && !message.method) return message
    }
  }
  throw new Error('the server closed the stream without an answer')
}

async function initialize(server, signal) {
  const init = await rpc(server, 'initialize', { protocolVersion: VERSION, capabilities: {}, clientInfo: { name: 'llm.wasm', version: '1' } }, signal)
  server.version = init.protocolVersion
  server.name ??= init.serverInfo?.name ?? new URL(server.url).host
  await rpc(server, 'notifications/initialized', undefined, signal)
}

async function request(server, method, params, signal) {
  try {
    return await rpc(server, method, params, signal)
  } catch (error) {
    if (error.status !== 404 || !server.session) throw error
    server.session = undefined
    await initialize(server, signal)
    return await rpc(server, method, params, signal)
  }
}

export async function connect(url, signal) {
  const server = { url, tools: [] }
  await initialize(server, signal)
  for (let cursor, pages = 1; ; pages++) {
    const page = await rpc(server, 'tools/list', cursor === undefined ? {} : { cursor }, signal)
    server.tools.push(...page.tools)
    const size = JSON.stringify(functions(server.tools)).length
    if (size > TOOLS_CHARS) throw new Error(`its tools are too long (${size} of ${TOOLS_CHARS} characters)`)
    if (!(cursor = page.nextCursor)) return server
    if (pages === PAGES) throw new Error(`it lists more than ${PAGES} pages of tools`)
  }
}

export const functions = (list = tools()) => list.map(tool => ({ type: 'function', function: { name: tool.name, description: tool.description ?? '', parameters: tool.inputSchema } }))

async function run({ function: { name, arguments: json } }, signal) {
  const server = servers.find(s => s.tools.some(t => t.name === name))
  if (!server) return `There is no tool named ${name}.`
  const result = await request(server, 'tools/call', { name, arguments: JSON.parse(json || '{}') }, signal)
  const text = result.content?.map(c => c.type === 'text' ? c.text : `[${c.type}]`).join('\n') ?? JSON.stringify(result.structuredContent)
  return `${result.isError ? 'Error: ' : ''}${text.slice(0, RESULT_CHARS)}`
}

const STYLE = `
#mcp { width: min(32rem, 100% - 2rem); margin: min(4rem, 8dvh) auto auto; max-height: 84dvh; overflow: auto; overflow-wrap: anywhere; padding: 1.1rem; border: 1px solid var(--line); border-radius: 12px; background: var(--raised); color: var(--ink); }
#mcp::backdrop { background: oklch(0 0 0 / 0.3); }
#mcp .close { float: right; padding: 0 .65rem; background: var(--sunken); color: var(--ink); }
#mcp div { clear: both; display: flex; flex-wrap: wrap; gap: 0.5rem; margin-top: 0.6rem; }
#mcp input { flex: 1 1 12rem; min-width: 0; padding: 0.5rem 0.7rem; border: 1px solid var(--line); border-radius: 8px; background: var(--bg); color: var(--ink); font: inherit; }
#mcp p, #servers { margin-top: 0.6rem; font-size: 0.875rem; color: var(--muted); }
#servers { padding-left: 1.1rem; }
#servers button { margin-left: 0.3rem; padding: 0.15rem 0.6rem; font-size: 0.875rem; background: none; border-color: var(--line); color: var(--ink); }
#servers button:hover { background: var(--bg); }
.answer:has(> details[hidden]):has(> div:empty) { display: none; }
.tool { color: var(--muted); font-size: 0.875rem; }
.tool pre { margin-top: 0.4rem; max-height: 12rem; }`

export async function use(calls, signal) {
  const results = await Promise.all(calls.map(call => run(call, signal).catch(error => `Error: ${error.message}`)))
  const note = document.createElement('details'), summary = document.createElement('summary')
  note.className = 'tool'
  summary.textContent = `Used ${calls.map(({ function: { name, arguments: json } }) => `${name} ${json.length > ARGUMENT_CHARS ? `${json.slice(0, ARGUMENT_CHARS)}…` : json}`).join(', ')}`
  note.append(summary, ...results.map(result => Object.assign(document.createElement('pre'), { textContent: result, tabIndex: 0 })))
  return { results, note }
}

export function panel(button) {
  const form = document.createElement('form')
  form.id = 'mcp'
  form.popover = 'auto'
  form.ariaLabel = 'MCP tools'
  document.head.append(Object.assign(document.createElement('style'), { textContent: STYLE }))
  form.innerHTML = '<button type="button" class="close" aria-label="Close tools">×</button><label for="mcp-url">MCP server address</label><div><input id="mcp-url" autofocus type="url" required placeholder="Streamable HTTP address"><button>Connect</button></div><p aria-live="polite">The server must allow this page (CORS).</p><ul id="servers"></ul>'
  const field = form.querySelector('input'), note = form.querySelector('p'), list = form.querySelector('ul')
  const submit = form.querySelector('div button')
  const hint = note.textContent
  let connecting
  form.querySelector('.close').onclick = () => {
    form.hidePopover()
    button.focus()
  }
  form.onbeforetoggle = e => {
    if (e.newState !== 'closed' || !connecting) return
    connecting.abort()
    connecting = undefined
    submit.disabled = false
    note.textContent = hint
  }
  const show = () => list.replaceChildren(...servers.map(server => {
    const item = document.createElement('li'), remove = document.createElement('button')
    item.textContent = `${server.name}: ${server.tools.map(t => t.name).join(', ')} `
    remove.type = 'button'
    remove.textContent = 'Remove'
    remove.onclick = () => { servers.splice(servers.indexOf(server), 1); show() }
    item.append(remove)
    return item
  }))
  form.onsubmit = async e => {
    e.preventDefault()
    if (connecting) return
    note.textContent = 'Connecting'
    submit.disabled = true
    const request = new AbortController()
    connecting = request
    try {
      const server = await connect(field.value.trim(), request.signal)
      if (request.signal.aborted) return
      const size = JSON.stringify(functions([...servers, server].flatMap(s => s.tools))).length
      if (size > TOOLS_CHARS) throw new Error(`its tools are too long (${size} of ${TOOLS_CHARS} characters)`)
      servers.push(server)
      field.value = ''
      note.textContent = `Connected to ${server.name}: ${server.tools.length === 1 ? '1 tool' : `${server.tools.length} tools`}.`
      show()
    } catch (error) {
      if (request.signal.aborted) return
      note.textContent = `Not connected: ${error instanceof TypeError ? 'no answer, or CORS blocks this page' : error.message}.`
    } finally {
      if (connecting === request) {
        connecting = undefined
        submit.disabled = false
      }
    }
  }
  button.parentElement.after(form)
  button.popoverTargetElement = form
  form.showPopover({ source: button })
}
