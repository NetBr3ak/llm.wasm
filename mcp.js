const L = (en,pl) => globalThis.document?.documentElement.lang === 'pl' ? pl : en
const VERSION = '2025-11-25'
export const servers = []
export const tools = () => servers.flatMap(server => server.tools)
const RESULT_CHARS = 4000
const TOOLS_CHARS = 8000
const PAGES = 20
const ARGUMENT_CHARS = 60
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
  throw new Error(L('the server closed the stream without an answer','serwer zakończył połączenie bez odpowiedzi'))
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
    if (size > TOOLS_CHARS) throw new Error(L('Tool list too long. Limit in characters: ','Za długa lista narzędzi. Limit znaków: ')+TOOLS_CHARS)
    if (!(cursor = page.nextCursor)) return server
    if (pages === PAGES) throw new Error(L('Too many pages of tools. Limit: ','Za dużo stron narzędzi. Limit: ')+PAGES)
  }
}

export const functions = (list = tools()) => list.map(tool => ({ type: 'function', function: { name: tool.name, description: tool.description ?? '', parameters: tool.inputSchema } }))

async function run({ function: { name, arguments: json } }, signal) {
  const server = servers.find(s => s.tools.some(t => t.name === name))
  if (!server) return L('There is no tool named ','Brak narzędzia o nazwie ')+name+'.'
  const result = await request(server, 'tools/call', { name, arguments: JSON.parse(json || '{}') }, signal)
  const text = result.content?.map(c => c.type === 'text' ? c.text : `[${c.type}]`).join('\n') ?? JSON.stringify(result.structuredContent)
  return (result.isError ? L('Error: ','Błąd: ') : '')+text.slice(0, RESULT_CHARS)
}

const STYLE = `
#mcp { overflow-wrap: anywhere; }
#mcp:popover-open { display: flex; flex-direction: column; }
#mcp label { font-weight: 600; }
#mcp div { display: flex; margin-top: 1rem; }
#mcp input { flex: 1 1 0; min-width: 0; padding: .5rem 1rem; border: 0; border-bottom: 2px solid var(--muted); border-radius: 0; background: var(--sunken); color: inherit; font: inherit; }
#mcp ::placeholder { color: var(--muted); opacity: 1; }
#mcp div button { background: var(--accent); color: var(--on); }
#mcp output { margin-bottom: 1rem; }
#mcp p { margin: 1rem 0; color: var(--muted); }
#servers { margin-bottom: 1rem; padding: 0; list-style: none; }
#servers li { padding: 1rem 0; border-top: 1px solid var(--line); }
#mcp .close { width: 100%; margin-top: auto; }
.answer:has(> details[hidden] + div:empty):not(:has(.actions)) { display: none; }
.tool { margin-top: 1rem; color: var(--muted); }
.tool pre { margin-top: .5rem; max-height: 12rem; }`

export async function use(calls, signal) {
  const results = await Promise.all(calls.map(call => run(call, signal).catch(error => L('Error: ','Błąd: ')+error.message)))
  const note = document.createElement('details'), summary = document.createElement('summary')
  note.className = 'tool'
  summary.textContent = L('Used ','Użyto ')+`${calls.map(({ function: { name, arguments: json } }) => `${name} ${json.length > 2 * ARGUMENT_CHARS ? `${json.slice(0, ARGUMENT_CHARS)}…${json.slice(-ARGUMENT_CHARS)}` : json}`).join(', ')}`
  note.append(summary, ...results.map(result => Object.assign(document.createElement('pre'), { textContent: result, tabIndex: 0 })))
  return { results, note }
}

export function panel(button) {
  const form = document.createElement('form')
  form.id = 'mcp'
  form.className = 'sheet'
  form.popover = 'auto'
  document.head.append(Object.assign(document.createElement('style'), { textContent: STYLE }))
  form.innerHTML = '<label for="mcp-url"></label><div><input id="mcp-url" autofocus type="url" required placeholder="https://"><button></button></div><p></p><output aria-live="polite"></output><ul id="servers"></ul><button type="button" class="close"></button>'
  const field = form.querySelector('input'), note = form.querySelector('output'), list = form.querySelector('ul')
  const submit = form.querySelector('div button')
  let connecting
  form.querySelector('.close').onclick = () => form.hidePopover()
  form.ontoggle = e => { if (e.newState === 'closed') button.focus() }
  form.onbeforetoggle = e => {
    if (e.newState === 'open') {
      form.ariaLabel = L('MCP tools','Narzędzia MCP')
      form.querySelector('label').textContent = L('Tool server address','Adres serwera narzędzi')+' (MCP, Streamable HTTP)'
      form.querySelector('p').textContent = L('Only connect trusted servers. They can receive parts of your chat. CORS must allow this page. No login.','Łącz się tylko z zaufanymi serwerami. Mogą otrzymać część rozmowy. Wymagany dostęp przez CORS bez logowania.')
      form.querySelector('.close').textContent = L('Close tools','Zamknij narzędzia')
      submit.textContent = L('Connect','Połącz')
      return show()
    }
    connecting?.abort()
    connecting = undefined
    submit.disabled = false
    note.textContent = ''
  }
  const show = () => list.replaceChildren(...servers.map(server => {
    const item = document.createElement('li'), remove = document.createElement('button')
    item.textContent = `${server.name}: ${server.tools.map(t => t.name).join(', ')} `
    remove.type = 'button'
    remove.textContent = L('Remove','Odłącz')
    remove.onclick = () => { servers.splice(servers.indexOf(server), 1); show() }
    item.append(remove)
    return item
  }))
  field.onblur = () => { if (!field.validity.valid && field.value) note.textContent = L('The address must start with https:// or http://','Adres musi zaczynać się od https:// lub http://') }
  field.oninput = () => { if (!connecting) note.textContent = '' }
  form.onsubmit = async e => {
    e.preventDefault()
    if (connecting) return
    note.textContent = L('Connecting…','Łączę…')
    submit.disabled = true
    const request = new AbortController()
    connecting = request
    try {
      const server = await connect(field.value.trim(), request.signal)
      if (request.signal.aborted) return
      const size = JSON.stringify(functions([...servers, server].flatMap(s => s.tools))).length
      if (size > TOOLS_CHARS) throw new Error(L('Remove a server to stay under the character limit of ','Odłącz serwer. Limit znaków: ')+TOOLS_CHARS)
      servers.push(server)
      field.value = ''
      note.textContent = L('Connected to ','Połączono z ')+server.name+L('. Tools: ','. Narzędzia: ')+server.tools.length
      show()
    } catch (error) {
      if (request.signal.aborted) return
      note.textContent = L('Not connected: ','Brak połączenia: ')+(error instanceof TypeError ? L('no answer or CORS blocked.','serwer nie odpowiada lub blokuje CORS.') : error.message)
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
