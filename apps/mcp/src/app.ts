import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { demoOAuth } from '@ai-lab/demo-oauth'
import { commerceFor } from '@ai-lab/mock-commerce'
import { createMcpHandler, McpServer, ResourceTemplate } from '@modelcontextprotocol/server'
import { loadSkills } from '@modelcontextprotocol/server/ext/skills/node'
import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { z } from 'zod'
import { jobs, simulation } from './jobs.js'
import { subscriptions } from './subscriptions.js'
import { summary, tasks } from './tasks.js'

const guide =
  '统计范围为全部模拟订单。GMV 是退款前支付总金额，单位为分。退款率 = 已退款订单数 / 支付订单数。'
const shopId = z.string().regex(/^\d{5}$/)
const jobInput = z.object({ jobId: z.string().uuid() })
const text = (value: string) => ({ content: [{ type: 'text' as const, text: value }] })

export async function createLab(
  origin: string,
  path = ':memory:',
  delay = 3000,
  privateFile?: string,
) {
  const oauth = demoOAuth(origin)
  const catalog = await loadSkills(fileURLToPath(new URL('../skills/public/', import.meta.url)))
  const db = jobs(path, delay, privateFile)
  const streams = subscriptions(db)
  const page = readFileSync(new URL('../index.html', import.meta.url), 'utf8')
  const handler = createMcpHandler(({ authInfo, era }) => {
    const user = z.string().parse(authInfo?.extra?.user)
    const commerce = commerceFor(user)
    async function read(path: string) {
      const response = await commerce.request(path)
      if (!response.ok) throw Error('店铺不存在或无权访问')
      return response.json()
    }
    const canGenerate = authInfo?.scopes.includes('reports:generate') === true
    const policy = authInfo?.extra?.policy
    const instructions = [
      '先用 list_shops 选择店铺。指标定义见 docs://commerce/metrics。',
      canGenerate
        ? '生成报告后通过任务接口或 get_report_job 查询。'
        : policy === 'hidden'
          ? ''
          : '生成和取消报告需额外申请 reports:generate 权限。',
    ].join('')
    const server = new McpServer(
      { name: 'ai-lab-commerce', version: '0.1.0' },
      {
        instructions,
        extensions: era === 'modern' && canGenerate ? [tasks(db, user)] : [],
      },
    )
    if (era === 'modern') catalog.attach(server)
    server.registerTool(
      'list_shops',
      { description: '列出本次授权允许读取的店铺', inputSchema: z.object({}) },
      async () => text(JSON.stringify(await read('/shops'))),
    )
    for (const [kind, name, description] of [
      ['orders', 'list_orders', '查询支付订单'],
      ['products', 'list_products', '查询商品'],
      ['metrics', 'get_metrics', '查询经营指标，金额单位为分'],
    ] as const) {
      server.registerTool(name, { description, inputSchema: z.object({ shopId }) }, async (args) =>
        text(JSON.stringify(await read(`/shops/${args.shopId}/${kind}`))),
      )
    }
    if (canGenerate || policy === 'challenge') {
      const requireReport = () => {
        if (!canGenerate) throw Error('缺少 reports:generate 权限')
      }
      server.registerTool(
        'generate_report',
        {
          description:
            '需要 reports:generate。提交异步经营报告，同一请求重试复用幂等键。返回 jobId 时用 get_report_job 查询。',
          inputSchema: simulation.extend({ shopId, idempotencyKey: z.string().min(1).max(128) }),
        },
        async (args) => {
          requireReport()
          const metrics = await read(`/shops/${args.shopId}/metrics`)
          return summary(db.create(user, args.idempotencyKey, metrics, args))
        },
      )
      server.registerTool(
        'cancel_report_job',
        { description: '需要 reports:generate。取消自己的报告作业', inputSchema: jobInput },
        ({ jobId }) => {
          requireReport()
          return summary(db.cancel(user, jobId))
        },
      )
    }
    server.registerTool(
      'get_report_job',
      { description: '查询报告进度和资源链接', inputSchema: jobInput },
      ({ jobId }) => summary(db.get(user, jobId)),
    )
    server.registerTool(
      'get_report_result',
      { description: '读取已完成的报告', inputSchema: jobInput },
      ({ jobId }) => {
        const j = db.get(user, jobId)
        return j.report ? text(j.report) : summary(j)
      },
    )
    server.registerResource(
      '经营指标定义',
      'docs://commerce/metrics',
      { mimeType: 'text/plain' },
      (uri) => ({ contents: [{ uri: uri.href, text: guide }] }),
    )
    server.registerResource(
      '报告正文',
      new ResourceTemplate('report://shop/{id}', { list: undefined }),
      { mimeType: 'text/markdown' },
      (uri, { id }) => {
        const report = db.get(user, z.string().uuid().parse(id)).report
        if (!report) throw Error('报告尚不可读')
        return { contents: [{ uri: uri.href, text: report, mimeType: 'text/markdown' }] }
      },
    )
    server.registerPrompt(
      'shop_diagnosis',
      { description: '分析指定店铺退款情况', argsSchema: z.object({ shopId }) },
      (args) => ({
        messages: [
          {
            role: 'user',
            content: {
              type: 'text',
              text:
                '请查询店铺 ' +
                args.shopId +
                ' 的经营指标，结合 docs://commerce/metrics 解释退款率。',
            },
          },
        ],
      }),
    )
    return server
  })
  const app = new Hono()
  app.use('*', async (c, next) => {
    if (
      c.req.header('host') !== new URL(origin).host ||
      (c.req.header('origin') && c.req.header('origin') !== origin)
    )
      return c.text('Forbidden', 403)
    c.header('Referrer-Policy', 'no-referrer')
    c.header('Cache-Control', 'no-store')
    c.header('X-Frame-Options', 'DENY')
    await next()
  })
  app.use('*', bodyLimit({ maxSize: 1024 * 1024 }))
  app.route('/', oauth.app)
  app.get('/favicon.ico', (c) => c.body(null, 204))
  app.get('/', (c) => c.html(page))
  for (const asset of ['client.js', 'transport.js', 'monitor.js', 'style.css']) {
    const file = readFileSync(new URL(`../${asset}`, import.meta.url), 'utf8')
    app.get(`/${asset}`, (c) =>
      c.body(file, 200, {
        'Content-Type': asset.endsWith('.css')
          ? 'text/css; charset=utf-8'
          : 'text/javascript; charset=utf-8',
      }),
    )
  }
  app.get('/callback', (c) => c.html(page))
  app.all('*', async (c) => {
    const token = c.req.header('Authorization')
    const principal = oauth.authenticate(token)
    if (!principal) {
      c.header(
        'WWW-Authenticate',
        `Bearer resource_metadata="${oauth.metadata}", scope="shops:read"`,
      )
      return c.json({ error: 'unauthorized' }, 401)
    }
    if (c.req.path.startsWith('/api/')) {
      if (c.req.method !== 'GET') return c.body(null, 405)
      return commerceFor(principal.user).request(c.req.path.slice(4))
    }
    if (c.req.path === '/lab/session' && c.req.method === 'GET')
      return c.json({
        user: principal.user,
        scopes: principal.scopes,
        jobs: db.list(principal.user),
      })
    if (c.req.path !== '/mcp') return c.notFound()
    const policy = c.req.header('X-Lab-Discovery') ?? 'hint'
    if (c.req.method === 'POST') {
      // Read the actual method and arguments. Headers alone never grant privileges.
      const req = c.req.raw
      const body = await req
        .clone()
        .json()
        .catch(() => null)
      const taskStream =
        body?.method === 'subscriptions/listen' && body.params?.notifications?.taskIds !== undefined
      const restricted =
        taskStream ||
        (typeof body?.method === 'string' && body.method.startsWith('tasks/')) ||
        (body?.method === 'tools/call' &&
          ['generate_report', 'cancel_report_job'].includes(body.params?.name))
      if (restricted && !principal.scopes.includes('reports:generate')) {
        c.header(
          'WWW-Authenticate',
          `Bearer error="insufficient_scope", resource_metadata="${oauth.metadata}", scope="shops:read reports:generate"`,
        )
        return c.json({ error: 'insufficient_scope' }, 403)
      }
      if (taskStream)
        return streams.stream(req, body, principal.user, () => !!oauth.authenticate(token))
    }
    return handler.fetch(c.req.raw, {
      authInfo: {
        clientId: principal.clientId,
        scopes: principal.scopes,
        token: token?.slice(7) ?? '',
        resource: new URL(`${origin}/mcp`),
        extra: { user: principal.user, policy },
      },
    })
  })
  return {
    app,
    async close() {
      streams.close()
      await handler.close()
      db.close()
    },
  }
}
