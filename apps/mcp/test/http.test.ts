import { randomBytes } from 'node:crypto'
import { challenge, clientId } from '@ai-lab/demo-oauth'
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import { afterAll, expect, it } from 'vitest'
import { createLab } from '../src/app.js'
import { tasksId } from '../src/tasks.js'

const origin = 'http://127.0.0.1:4310'
const lab = await createLab(origin, ':memory:', 400)
afterAll(() => lab.close())
const resource = `${origin}/mcp`
const redirect_uri = `${origin}/callback`
async function request(
  path: string,
  body?: URLSearchParams | string,
  headers: Record<string, string> = {},
) {
  return lab.app.request(origin + path, {
    method: body ? 'POST' : 'GET',
    ...(body ? { body } : {}),
    headers: { Host: new URL(origin).host, ...headers },
  })
}
async function login(user: string, scope = 'shops:read reports:generate') {
  const verifier = randomBytes(32).toString('base64url')
  const common = { client_id: clientId, resource, redirect_uri }
  const query = new URLSearchParams({
    ...common,
    scope,
    state: 'test',
    response_type: 'code',
    code_challenge_method: 'S256',
    code_challenge: challenge(verifier),
  })
  const html = await (await request(`/oauth/authorize?${query}`)).text()
  const ticket = html.match(/name="ticket" value="(.*?)"/)?.[1]
  const r = await request(
    '/oauth/authorize',
    new URLSearchParams({ ticket: String(ticket), user, choice: 'allow' }),
  )
  const code = new URL(String(r.headers.get('location'))).searchParams.get('code')
  const response = await request(
    '/oauth/token',
    new URLSearchParams({
      ...common,
      code: String(code),
      grant_type: 'authorization_code',
      code_verifier: verifier,
    }),
  )
  return (await response.json()).access_token as string
}
const version = '2026-07-28'
function client(token: string, native = false, policy = 'hint') {
  let id = 0
  async function raw(method: string, params: Record<string, unknown> = {}) {
    const _meta = {
      'io.modelcontextprotocol/protocolVersion': version,
      'io.modelcontextprotocol/clientInfo': { name: 'lab', version: '1' },
      'io.modelcontextprotocol/clientCapabilities': {
        extensions: { ...(native ? { [tasksId]: {} } : {}), 'io.modelcontextprotocol/skills': {} },
      },
    }
    const name =
      params.taskId ??
      (method === 'resources/read'
        ? params.uri
        : method === 'tools/call' || method === 'prompts/get'
          ? params.name
          : null)
    const res = await request(
      '/mcp',
      JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params: { ...params, _meta } }),
      {
        Authorization: `Bearer ${token}`,
        'X-Lab-Discovery': policy,
        Accept: 'application/json, text/event-stream',
        'Content-Type': 'application/json',
        'Mcp-Method': method,
        'MCP-Protocol-Version': version,
        ...(name ? { 'Mcp-Name': String(name) } : {}),
      },
    )
    return res
  }
  async function rpc(method: string, params: Record<string, unknown> = {}) {
    const res = await raw(method, params)
    const payload = await res.text()
    expect(res.status, payload).toBe(200)
    const message = JSON.parse(payload)
    if (message.error) throw Error(JSON.stringify(message.error))
    return message.result
  }
  return {
    rpc,
    raw,
    call: (name: string, args: Record<string, unknown> = {}) =>
      rpc('tools/call', { name, arguments: args }),
  }
}
it('challenges unauthenticated clients and validates origins', async () => {
  expect((await request('/mcp', '{}')).headers.get('www-authenticate')).toContain(
    'resource_metadata',
  )
  expect((await request('/mcp', '{}', { Origin: 'https://example.org' })).status).toBe(403)
  expect((await request('/.well-known/oauth-protected-resource/mcp')).status).toBe(200)
})
it('discovers tools, prompts, public skills and authorized resources', async () => {
  const c = client(await login('alice'))
  expect((await c.rpc('server/discover')).capabilities.extensions).toHaveProperty([tasksId])
  expect((await c.rpc('tools/list')).tools.length).toBeGreaterThan(4)
  expect((await c.call('list_shops')).content[0].text).toContain('10001')
  expect((await c.call('list_orders', { shopId: '20001' })).isError).toBe(true)
  expect(
    (await c.rpc('prompts/get', { name: 'shop_diagnosis', arguments: { shopId: '10001' } }))
      .messages,
  ).toHaveLength(1)
  const skills = await c.rpc('skills/list')
  expect(skills.skills).toHaveLength(1)
  const uri = skills.skills[0].uri
  expect((await c.rpc('skills/get', { uri })).skill.uri).toBe(uri)
  expect((await c.rpc('resources/read', { uri })).contents[0].text).toContain('shop-guide')
  expect(
    (await c.rpc('resources/read', { uri: 'docs://commerce/metrics' })).contents[0].text,
  ).toContain('退款率')
  await expect(c.rpc('resources/read', { uri: 'skill://diagnose/SKILL.md' })).rejects.toThrow()
  const limited = client(await login('alice', 'shops:read'))
  const tools = JSON.stringify(await limited.rpc('tools/list'))
  expect(tools).not.toContain('generate_report')
  expect(tools).not.toContain('cancel_report_job')
  expect((await limited.rpc('server/discover')).capabilities.extensions).not.toHaveProperty([
    tasksId,
  ])
})
it('supports fallback job handles, idempotency, task handles, isolation and cancellation', async () => {
  const alice = await login('alice')
  const ordinary = client(alice),
    native = client(alice, true),
    bob = client(await login('bob'), true)
  const args = { shopId: '10001', idempotencyKey: 'example' }
  const job = await ordinary.call('generate_report', args)
  expect(job.resultType).toBe('complete')
  const jobId = job.structuredContent.jobId
  expect((await ordinary.call('generate_report', args)).structuredContent.jobId).toBe(jobId)
  expect((await ordinary.call('generate_report', { ...args, shopId: '10002' })).isError).toBe(true)
  const task = await native.call('generate_report', { ...args, idempotencyKey: 'native' })
  expect(task.resultType, JSON.stringify(task)).toBe('task')
  const taskId = task.taskId
  await expect(bob.rpc('tasks/get', { taskId })).rejects.toThrow()
  const other = await native.call('generate_report', { ...args, idempotencyKey: 'cancel' })
  await native.rpc('tasks/cancel', { taskId: other.taskId })
  expect((await native.rpc('tasks/get', { taskId: other.taskId })).status).toBe('cancelled')
  await expect
    .poll(async () => (await native.rpc('tasks/get', { taskId })).status, { timeout: 3000 })
    .toBe('completed')
  const done = await native.rpc('tasks/get', { taskId })
  expect(done.result.structuredContent.status).toBe('completed')
  const uri = (await ordinary.call('get_report_job', { jobId })).structuredContent.uri
  expect((await ordinary.rpc('resources/read', { uri })).contents[0].text).toContain('33.3%')
  await expect(bob.rpc('resources/read', { uri })).rejects.toThrow()
})
it('connects with the official SDK client over the fetch adapter', async () => {
  const token = await login('bob')
  const sdk = new Client({ name: 'lab-client', version: '1.0.0' })
  const transport = new StreamableHTTPClientTransport(new URL(resource), {
    requestInit: { headers: { Authorization: `Bearer ${token}` } },
    fetch: async (input, init) => {
      const req = new Request(input, init)
      req.headers.set('Host', new URL(origin).host)
      return lab.app.fetch(req)
    },
  })
  try {
    await sdk.connect(transport)
    const tools = await sdk.listTools()
    expect(tools.tools.some((t) => t.name === 'get_metrics')).toBe(true)
    const result = await sdk.callTool({ name: 'list_shops', arguments: {} })
    expect(JSON.stringify(result)).toContain('20001')
    expect(JSON.stringify(result)).not.toContain('10001')
  } finally {
    await sdk.close()
  }
})

it('uses the same tenant filter for REST and MCP and does not pass the bearer downstream', async () => {
  const token = await login('bob')
  const headers = { Authorization: `Bearer ${token}` }
  expect((await request('/api/shops/10001/orders', undefined, headers)).status).toBe(404)
  const rows = await (await request('/api/shops/20001/orders', undefined, headers)).json()
  expect(rows[0].product).toBe('键盘')
  expect((await request('/api/shops', '{}', headers)).status).toBe(405)
})

it('lets a client discover additional tools without bypassing HTTP step-up consent', async () => {
  const token = await login('alice', 'shops:read')
  for (const policy of ['hidden', 'hint', 'challenge']) {
    const c = client(token, true, policy)
    const tools = await c.rpc('tools/list')
    expect(tools.tools).toHaveLength(policy === 'challenge' ? 8 : 6)
    const info = await c.rpc('server/discover')
    expect(info.instructions.includes('reports:generate')).toBe(policy !== 'hidden')
    for (const name of ['generate_report', 'cancel_report_job']) {
      const r = await c.raw('tools/call', {
        name,
        arguments: { shopId: '10001', idempotencyKey: 'forbidden' },
      })
      expect(r.status).toBe(403)
      expect(r.headers.get('www-authenticate')).toContain('scope="shops:read reports:generate"')
    }
    expect((await c.raw('subscriptions/listen', { notifications: { taskIds: [] } })).status).toBe(
      403,
    )
  }
  const retry = client(await login('alice'), true)
  const task = await retry.call('generate_report', { shopId: '10001', idempotencyKey: 'forbidden' })
  expect(task.status).toBe('working')
})
async function subscribe(c: ReturnType<typeof client>, ...taskIds: string[]) {
  return c.raw('subscriptions/listen', { notifications: { taskIds } })
}
function streamReader(response: Response) {
  expect(response.headers.get('content-type')).toContain('text/event-stream')
  const reader = response.body?.getReader()
  if (!reader) throw Error('missing stream')
  return {
    async next() {
      const event = await reader.read()
      if (event.done) return null
      return JSON.parse(new TextDecoder().decode(event.value).slice(6))
    },
    close: () => reader.cancel(),
  }
}
it('acknowledges one stream for multiple tasks, delivers full terminal states and recovers misses', async () => {
  const c = client(await login('alice'), true)
  const args = { shopId: '10001' }
  const ok = await c.call('generate_report', { ...args, idempotencyKey: 'success' })
  const bad = await c.call('generate_report', {
    ...args,
    idempotencyKey: 'fail',
    simulateFailure: true,
  })
  const cancel = await c.call('generate_report', {
    ...args,
    idempotencyKey: 'interrupt',
    durationSeconds: 600,
  })
  expect(cancel.pollIntervalMs).toBe(10000)
  const ids = [ok.taskId, bad.taskId, cancel.taskId]
  const stream = streamReader(await subscribe(c, ...ids))
  const ack = await stream.next()
  expect(ack.method).toBe('notifications/subscriptions/acknowledged')
  expect(ack.params.notifications.taskIds).toEqual(ids)
  for (const id of ids) {
    const m = await stream.next()
    expect(m.method).toBe('notifications/tasks')
    expect(m.params._meta).toEqual(ack.params._meta)
    expect(m.params).toMatchObject({ taskId: id, status: 'working' })
  }
  await c.rpc('tasks/cancel', { taskId: cancel.taskId })
  expect((await stream.next()).params.status).toBe('cancelled')
  const ends = [(await stream.next()).params, (await stream.next()).params]
  expect(ends.find((s) => s.taskId === ok.taskId).result.structuredContent.uri).toBe(
    `report://shop/${ok.taskId}`,
  )
  expect(ends.find((s) => s.taskId === bad.taskId)).toMatchObject({
    status: 'failed',
    error: { code: -32603 },
  })
  await stream.close()
  const recovered = streamReader(await subscribe(c, ok.taskId))
  expect((await recovered.next()).method).toBe('notifications/subscriptions/acknowledged')
  expect((await recovered.next()).params.status).toBe('completed')
  await recovered.close()
})
it('checks capability and ownership, and stops delivery after revocation', async () => {
  const token = await login('bob')
  const bob = client(token, true)
  const task = await bob.call('generate_report', { shopId: '20001', idempotencyKey: 'bob-event' })
  const unsupported = await subscribe(client(token), task.taskId)
  expect((await unsupported.json()).error.code).toBe(-32021)
  const alice = await login('alice')
  const forbidden = await subscribe(client(alice, true), task.taskId)
  expect((await forbidden.json()).error.code).toBe(-32602)
  const session = await request('/lab/session', undefined, { Authorization: `Bearer ${alice}` })
  expect(await session.text()).not.toContain(task.taskId)
  const stream = streamReader(await subscribe(bob, task.taskId))
  await stream.next()
  await stream.next()
  await request('/oauth/revoke', new URLSearchParams({ token }))
  expect(await stream.next()).toBeNull()
  await stream.close()
})
