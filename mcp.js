const VERSION = '2025-11-25'
export const servers = []
export const tools = () => servers.flatMap(server => server.tools)
const RESULT_CHARS = 4000
const TOOLS_CHARS = 8000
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
  if (!response.ok) throw new Error(`${method}: HTTP ${response.status}`)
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

export async function connect(url) {
  const server = { url, tools: [] }
  const init = await rpc(server, 'initialize', { protocolVersion: VERSION, capabilities: {}, clientInfo: { name: 'llm.wasm', version: '1' } })
  server.version = init.protocolVersion
  server.name = init.serverInfo?.name ?? new URL(url).host
  await rpc(server, 'notifications/initialized')
  for (let cursor; ;) {
    const page = await rpc(server, 'tools/list', cursor === undefined ? {} : { cursor })
    server.tools.push(...page.tools)
    if (!(cursor = page.nextCursor)) return server
  }
}

const pyJson = v => Array.isArray(v) ? `[${v.map(pyJson).join(', ')}]`
  : v && typeof v === 'object' ? `{${Object.entries(v).map(([k, x]) => `${JSON.stringify(k)}: ${pyJson(x)}`).join(', ')}}`
  : JSON.stringify(v)

export const system = (list = tools()) => `# Tools\n\nYou are provided with function signatures within <tools></tools> XML tags:\n<tools>${
  list.map(t => `\n${pyJson({ type: 'function', function: { name: t.name, description: t.description ?? '', parameters: t.inputSchema } })}`).join('')
}\n</tools>\n\nTool usage guidelines:\n- You may call zero or more functions. If no function calls are needed, just answer normally and do not include any <function ... </function>.\n- When calling a function, return an XML object within <function ... </function> using:\n<function name="function-name"><param name="param-name">param-value</param></function>\n- param-value may be multi-line. If it contains <, & or newline characters, wrap it in a CDATA block: <param name="param-name"><![CDATA[...multi-line value...]]></param>`

function parsed(value) {
  try { return JSON.parse(value) } catch { return value }
}

export function calls(answer, list = tools()) {
  const reply = answer.replace(/^<think>[\s\S]*?(<\/think>|$)/, '')
  return Array.from(reply.matchAll(/<function name="([^"]*)">([\s\S]*?)<\/function>/g), ([, name, body]) => {
    const properties = list.find(t => t.name === name)?.inputSchema?.properties ?? {}
    const args = Object.fromEntries(Array.from(body.matchAll(/<param name="([^"]*)">(?:<!\[CDATA\[([\s\S]*?)\]\]>|([\s\S]*?))<\/param>/g),
      ([, key, cdata, raw]) => {
        const value = cdata ?? raw
        return [key, /^(number|integer|boolean|object|array)$/.test(properties[key]?.type) ? parsed(value) : value]
      }))
    return { name, args }
  })
}

async function run({ name, args }, signal) {
  const server = servers.find(s => s.tools.some(t => t.name === name))
  if (!server) return `There is no tool named ${name}.`
  const result = await rpc(server, 'tools/call', { name, arguments: args }, signal)
  const text = result.content?.map(c => c.type === 'text' ? c.text : `[${c.type}]`).join('\n') ?? JSON.stringify(result.structuredContent)
  return `${result.isError ? 'Error: ' : ''}${text.slice(0, RESULT_CHARS)}`
}

const STYLE = `
#mcp { width: min(32rem, 100% - 2rem); margin: 4rem auto auto; padding: 1.1rem; border: 1px solid var(--line); border-radius: 12px; background: var(--raised); color: var(--ink); }
#mcp::backdrop { background: oklch(0 0 0 / 0.3); }
#mcp div { display: flex; gap: 0.5rem; margin-top: 0.6rem; }
#mcp input { flex: 1; min-width: 0; padding: 0.5rem 0.7rem; border: 1px solid var(--line); border-radius: 8px; background: var(--bg); color: var(--ink); font: inherit; }
#mcp p, #servers { margin-top: 0.6rem; font-size: 0.875rem; color: var(--muted); }
#servers { padding-left: 1.1rem; }
#servers button { margin-left: 0.3rem; padding: 0.15rem 0.6rem; font-size: 0.875rem; background: none; border-color: var(--line); color: var(--ink); }
#servers button:hover { background: var(--bg); }
.answer:has(> details[hidden]):has(> div:empty) { display: none; }
.tool { color: var(--muted); font-size: 0.875rem; }
.tool pre { margin-top: 0.4rem; max-height: 12rem; }`

export async function use(todo, signal) {
  const results = await Promise.all(todo.map(call => run(call, signal).catch(error => `Error: ${error.message}`)))
  const note = document.createElement('details'), summary = document.createElement('summary')
  note.className = 'tool'
  summary.textContent = `Used ${todo.map(call => call.name).join(', ')}`
  note.append(summary, ...results.map(result => Object.assign(document.createElement('pre'), { textContent: result, tabIndex: 0 })))
  return { results, note }
}

export function panel(button, changed) {
  const form = document.createElement('form')
  form.id = 'mcp'
  form.popover = 'auto'
  form.ariaLabel = 'MCP tools'
  document.head.append(Object.assign(document.createElement('style'), { textContent: STYLE }))
  form.innerHTML = '<label for="mcp-url">MCP server address</label><div><input id="mcp-url" type="url" required placeholder="Streamable HTTP address"><button>Connect</button></div><p aria-live="polite">Nothing is saved: a server stays until you close the page. The server must allow this page (CORS).</p><ul id="servers"></ul>'
  const field = form.querySelector('input'), note = form.querySelector('p'), list = form.querySelector('ul')
  const show = () => list.replaceChildren(...servers.map(server => {
    const item = document.createElement('li'), remove = document.createElement('button')
    item.textContent = `${server.name}: ${server.tools.map(t => t.name).join(', ')} `
    remove.type = 'button'
    remove.textContent = 'Remove'
    remove.onclick = () => { servers.splice(servers.indexOf(server), 1); show(); changed() }
    item.append(remove)
    return item
  }))
  form.onsubmit = async e => {
    e.preventDefault()
    note.textContent = 'Connecting'
    try {
      const server = await connect(field.value.trim())
      const size = system([...servers, server].flatMap(s => s.tools)).length
      if (size > TOOLS_CHARS) throw new Error(`its tools take ${size} characters with the others, more than the ${TOOLS_CHARS} that leave room to chat`)
      servers.push(server)
      field.value = ''
      note.textContent = `Connected to ${server.name}: ${server.tools.length === 1 ? '1 tool' : `${server.tools.length} tools`}.`
      show()
      changed()
    } catch (error) {
      note.textContent = `Not connected: ${error instanceof TypeError ? 'the server did not answer, or does not allow this page (CORS)' : error.message}.`
    }
  }
  button.parentElement.after(form)
  button.popoverTargetElement = form
  form.showPopover()
}
