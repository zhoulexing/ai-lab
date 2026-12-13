// Browser MCP client. Save transient PKCE state and an optional pending report across redirects.
// Access and refresh tokens never enter the inspector or browser storage.
const client_id = 'ai-lab-local'
const resource = `${location.origin}/mcp`
const redirect_uri = `${location.origin}/callback`
const version = '2026-07-28'
const tasks = 'io.modelcontextprotocol/tasks'
let grant
let refreshing
let nextId = 0
export const session = () => grant && { scope: grant.scope, expiry: grant.expiry }
export const policy = () => sessionStorage.getItem('policy') || 'hint'
export const random = () =>
  crypto.randomUUID().replaceAll('-', '') + crypto.randomUUID().replaceAll('-', '')
export const log = (method, data) =>
  window.dispatchEvent(new CustomEvent('trace', { detail: { method, data } }))
export async function probe() {
  const r = await fetch('/mcp')
  log(`GET /mcp · ${r.status}`, { challenge: r.headers.get('www-authenticate') })
  for (const suffix of ['oauth-protected-resource/mcp', 'oauth-authorization-server']) {
    const path = `/.well-known/${suffix}`
    const data = await (await fetch(path)).json()
    log(`GET ${path}`, data)
  }
}
export async function login(scope, pending) {
  const state = random(),
    verifier = random()
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))
  const code_challenge = btoa(String.fromCharCode(...new Uint8Array(hash)))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replaceAll('=', '')
  sessionStorage.setItem('login', JSON.stringify({ state, verifier, pending }))
  location.href =
    '/oauth/authorize?' +
    new URLSearchParams({
      client_id,
      redirect_uri,
      resource,
      scope,
      state,
      code_challenge,
      code_challenge_method: 'S256',
      response_type: 'code',
    })
}
export async function callback() {
  const q = new URLSearchParams(location.search)
  history.replaceState(null, '', '/')
  const saved = JSON.parse(sessionStorage.getItem('login'))
  sessionStorage.removeItem('login')
  if (!saved || saved.state !== q.get('state') || q.get('iss') !== location.origin)
    throw Error('授权回调不匹配')
  if (!q.has('code')) throw Error('已拒绝本次授权，未发起业务请求。')
  await probe()
  log('OAuth · 回调', {
    issuer: q.get('iss'),
    stateMatched: true,
    PKCE: 'S256',
    code: '已收到一次性授权码',
  })
  await token({
    grant_type: 'authorization_code',
    code: q.get('code'),
    code_verifier: saved.verifier,
    redirect_uri,
  })
  return saved.pending
}
async function token(fields) {
  const r = await fetch('/oauth/token', {
    method: 'POST',
    body: new URLSearchParams({ client_id, resource, ...fields }),
  })
  if (!r.ok) throw Object.assign(Error('授权已失效，请刷新页面并重新登录'), { status: 401 })
  grant = await r.json()
  grant.expiry = Date.now() + grant.expires_in * 1000
  log('POST /oauth/token', {
    grant_type: fields.grant_type,
    scope: grant.scope,
    expires_in: grant.expires_in,
    refreshTokenIssued: !!grant.refresh_token,
  })
}
export function refresh() {
  refreshing ??= token({ grant_type: 'refresh_token', refresh_token: grant.refresh_token }).finally(
    () => {
      refreshing = undefined
    },
  )
  return refreshing
}
export async function logout() {
  await refreshing
  const revoked = await fetch('/oauth/revoke', {
    method: 'POST',
    body: new URLSearchParams({ token: grant.refresh_token }),
  })
  if (!revoked.ok) throw Error('撤销失败，请重试')
  grant = undefined
  location.replace('/')
}
async function authorized(headers) {
  if (!grant) throw Error('请先授权')
  if (Date.now() > grant.expiry - 20000) await refresh()
  return { ...headers, Authorization: `Bearer ${grant.access_token}` }
}
export async function snapshot() {
  const r = await fetch('/lab/session', { headers: await authorized({}) })
  if (!r.ok) throw Error('授权已过期，请重新登录')
  return r.json()
}
async function send(method, params, native, signal, legacy = false) {
  const name = params.taskId ?? (method === 'resources/read' ? params.uri : params.name)
  const headers = {
    'Content-Type': 'application/json',
    Accept: 'application/json, text/event-stream',
    'X-Lab-Discovery': policy(),
  }
  const extensions = { 'io.modelcontextprotocol/skills': {}, ...(native ? { [tasks]: {} } : {}) }
  const clientInfo = { name: 'ai-lab-web', version: '2' }
  if (legacy) {
    params = { protocolVersion: '2025-06-18', clientInfo, capabilities: {} }
  } else {
    headers['MCP-Protocol-Version'] = version
    headers['Mcp-Method'] = method
    if (name) headers['Mcp-Name'] = name
    params = {
      ...params,
      _meta: {
        'io.modelcontextprotocol/protocolVersion': version,
        'io.modelcontextprotocol/clientInfo': clientInfo,
        'io.modelcontextprotocol/clientCapabilities': { extensions },
      },
    }
  }
  const request = { jsonrpc: '2.0', id: ++nextId, method, params }
  const response = await fetch('/mcp', {
    method: 'POST',
    headers: await authorized(headers),
    body: JSON.stringify(request),
    signal,
  })
  if (!response.ok) {
    const challenge = response.headers.get('www-authenticate')
    const reply = await response.json().catch(() => ({}))
    log(`${method} · ${response.status}`, { request, challenge, reply })
    const msg =
      response.status === 403
        ? '权限不足，请申请报告权限'
        : response.status === 401
          ? '授权失效，请重新登录'
          : reply.error?.message || '请求失败'
    throw Object.assign(Error(msg), { status: response.status })
  }
  return { response, request }
}
export async function rpc(method, params = {}, native = true, signal) {
  const { response, request } = await send(method, params, native, signal, method === 'initialize')
  const raw = await response.text()
  const reply = JSON.parse(
    raw.startsWith('event:') || raw.startsWith('data:') ? raw.match(/^data: *(.*)$/m)[1] : raw,
  )
  log(method + (method === 'tools/call' ? ` · ${params.name}` : ''), { request, reply })
  if (reply.error)
    throw Object.assign(Error(reply.error.message), { protocolError: reply.error.code })
  if (reply.result.isError) throw Error(reply.result.content[0].text)
  return reply.result
}
export const call = (name, args = {}, native = true, signal) =>
  rpc('tools/call', { name, arguments: args }, native, signal)
export const read = async (uri) => (await rpc('resources/read', { uri })).contents[0].text

// POST + a bearer header cannot be expressed with browser EventSource.
export async function listen(ids, signal, receive) {
  const { response, request } = await send(
    'subscriptions/listen',
    { notifications: { taskIds: ids } },
    true,
    signal,
  )
  log(request.method, { request, transport: response.headers.get('Content-Type') })
  if (!response.headers.get('Content-Type')?.startsWith('text/event-stream'))
    throw Error('未获得 SSE 响应')
  let buffer = '',
    acked = false
  for await (const chunk of response.body.pipeThrough(new TextDecoderStream())) {
    buffer += chunk
    const frames = buffer.split(/\r?\n\r?\n/)
    buffer = frames.pop()
    for (const frame of frames) {
      const data = frame
        .split(/\r?\n/)
        .filter((line) => line.startsWith('data:'))
        .map((line) => line.slice(5))
        .join('\n')
      if (!data) continue
      const m = JSON.parse(data)
      if (m.params?._meta?.['io.modelcontextprotocol/subscriptionId'] !== request.id)
        throw Error('订阅结束或 ID 不匹配')
      log(m.method, m)
      if (!acked) {
        if (
          m.method !== 'notifications/subscriptions/acknowledged' ||
          !ids.every((id) => m.params.notifications?.taskIds?.includes(id))
        )
          throw Error('服务端未接受全部订阅')
        acked = true
        receive(null)
      } else if (m.method === 'notifications/tasks' && ids.includes(m.params.taskId))
        receive(m.params)
    }
  }
  throw Error('SSE 连接结束')
}
