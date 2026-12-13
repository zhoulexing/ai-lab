const el = (id) => document.getElementById(id)
const client_id = 'ai-lab-local'
const resource = `${location.origin}/mcp`
const redirect_uri = `${location.origin}/callback`
const version = '2026-07-28'
const tasks = 'io.modelcontextprotocol/tasks'
let grant
let counter = 0
let operation
const random = () =>
  crypto.randomUUID().replaceAll('-', '') + crypto.randomUUID().replaceAll('-', '')
const status = (s) => {
  el('notice').textContent = s
}
function log(method, data) {
  const item = document.createElement('details')
  const title = document.createElement('summary')
  const body = document.createElement('pre')
  title.textContent = `${new Date().toLocaleTimeString()}   ${method}`
  body.textContent = JSON.stringify(data, null, 2)
  item.append(title, body)
  el('log').firstElementChild?.removeAttribute('open')
  item.open = true
  el('log').prepend(item)
  if (el('log').childElementCount > 60) el('log').lastElementChild.remove()
  el('log').scrollTop = 0
}
function on(node, fn) {
  node.onclick = () =>
    Promise.resolve()
      .then(fn)
      .catch((err) => status(err.message))
}
async function login() {
  const state = random()
  const verifier = random()
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))
  const code_challenge = btoa(String.fromCharCode(...new Uint8Array(hash)))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replaceAll('=', '')
  sessionStorage.setItem('login', JSON.stringify({ state, verifier }))
  location.href =
    '/oauth/authorize?' +
    new URLSearchParams({
      client_id,
      redirect_uri,
      resource,
      scope: 'shops:read reports:generate',
      state,
      code_challenge,
      code_challenge_method: 'S256',
      response_type: 'code',
    })
}
async function token(fields) {
  const response = await fetch('/oauth/token', {
    method: 'POST',
    body: new URLSearchParams({ client_id, resource, ...fields }),
  })
  if (!response.ok) throw Error('授权已失效，请重新登录')
  grant = await response.json()
  grant.expiry = Date.now() + grant.expires_in * 1000
  log('oauth/token', {
    grant_type: fields.grant_type,
    scope: grant.scope,
    expires_in: grant.expires_in,
  })
  status(`已授权 · 访问令牌有效期 ${grant.expires_in} 秒`)
}
let refreshing
function refresh() {
  refreshing ??= token({ grant_type: 'refresh_token', refresh_token: grant.refresh_token }).finally(
    () => {
      refreshing = undefined
    },
  )
  return refreshing
}
async function rpc(method, params = {}, native = false) {
  if (!grant) throw Error('请登录')
  if (Date.now() > grant.expiry - 10000) await refresh()
  const name = params.taskId ?? (method === 'resources/read' ? params.uri : params.name)
  const headers = {
    Authorization: `Bearer ${grant.access_token}`,
    Accept: 'application/json, text/event-stream',
    'Content-Type': 'application/json',
    'Mcp-Method': method,
    'MCP-Protocol-Version': version,
  }
  if (name) headers['Mcp-Name'] = name
  const extensions = { 'io.modelcontextprotocol/skills': {}, ...(native ? { [tasks]: {} } : {}) }
  const _meta = {
    'io.modelcontextprotocol/protocolVersion': version,
    'io.modelcontextprotocol/clientInfo': { name: 'ai-lab-web', version: '1' },
    'io.modelcontextprotocol/clientCapabilities': { extensions },
  }
  const request = { jsonrpc: '2.0', id: ++counter, method, params: { ...params, _meta } }
  const response = await fetch('/mcp', { method: 'POST', headers, body: JSON.stringify(request) })
  const reply = await response.json()
  log(method, { request, reply })
  if (!response.ok || reply.error) throw Error(reply.error?.message ?? '请求失败')
  if (reply.result.isError) throw Error(reply.result.content[0].text)
  return reply.result
}
const call = (name, args = {}, native = false) =>
  rpc('tools/call', { name, arguments: args }, native)
const read = (uri) => rpc('resources/read', { uri })
const selected = () => ({ shopId: el('shop').value })
async function start() {
  const q = new URLSearchParams(location.search)
  if (location.pathname !== '/callback') return
  history.replaceState(null, '', '/')
  const saved = JSON.parse(sessionStorage.getItem('login'))
  sessionStorage.removeItem('login')
  if (!saved || saved.state !== q.get('state') || q.get('iss') !== location.origin)
    throw Error('授权回调不匹配')
  if (!q.has('code')) throw Error('用户拒绝授权')
  await token({
    grant_type: 'authorization_code',
    code: q.get('code'),
    code_verifier: saved.verifier,
    redirect_uri,
  })
  for (const key of ['refresh', 'logout', 'discovery', 'jobs']) el(key).disabled = false
  await rpc('server/discover')
  const shops = JSON.parse((await call('list_shops')).content[0].text)
  for (const shop of shops) el('shop').add(new Option(shop.name, shop.id))
}
async function report() {
  const native = el('native').checked
  const slot = { native }
  operation = slot
  el('generate').disabled = true
  el('report').textContent = '报告生成中…'
  try {
    const job = await call('generate_report', { ...selected(), idempotencyKey: random() }, native)
    slot.native = job.resultType === 'task'
    slot.id = job.taskId ?? job.structuredContent.jobId
    el('cancel').disabled = false
    for (let n = 0; n < 60; n++) {
      await new Promise((resolve) => setTimeout(resolve, job.pollIntervalMs ?? 500))
      if (operation !== slot) return
      const state = slot.native
        ? await rpc('tasks/get', { taskId: slot.id }, true)
        : (await call('get_report_job', { jobId: slot.id })).structuredContent
      if (state.status === 'cancelled') {
        el('report').textContent = '已取消'
        return
      }
      if (state.status === 'completed') {
        const uri = slot.native ? state.result.structuredContent.uri : state.uri
        el('report').textContent = (await read(uri)).contents[0].text
        return
      }
      if (state.status !== 'working') throw Error('报告未完成，请查看调用记录')
    }
    throw Error('等待超时')
  } catch (err) {
    el('report').textContent = err.message
  } finally {
    operation = undefined
    el('generate').disabled = false
    el('cancel').disabled = true
  }
}
on(el('login'), login)
on(el('refresh'), refresh)
on(el('logout'), async () => {
  operation = undefined
  await fetch('/oauth/revoke', {
    method: 'POST',
    body: new URLSearchParams({ token: grant.refresh_token }),
  })
  location.replace('/')
})
for (const btn of document.querySelectorAll('[data-method]')) on(btn, () => rpc(btn.dataset.method))
on(el('skill'), async () => {
  const { skills } = await rpc('skills/list')
  const uri = skills[0].uri
  await rpc('skills/get', { uri })
  await read(uri)
})
on(el('orders'), () => call('list_orders', selected()))
on(el('metrics'), () => read('docs://commerce/metrics'))
on(el('generate'), report)
on(el('cancel'), () =>
  operation.native
    ? rpc('tasks/cancel', { taskId: operation.id }, true)
    : call('cancel_report_job', { jobId: operation.id }),
)
start().catch((err) => status(err.message))
