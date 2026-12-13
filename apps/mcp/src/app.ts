import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { demoOAuth } from '@ai-lab/demo-oauth'
import { commerceFor } from '@ai-lab/mock-commerce'
import { createMcpHandler, McpServer, ResourceTemplate } from '@modelcontextprotocol/server'
import { loadSkills } from '@modelcontextprotocol/server/ext/skills/node'
import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { z } from 'zod'
import { jobs } from './jobs.js'
import { summary, tasks } from './tasks.js'

const guide =
  '统计范围为全部模拟订单。GMV 是退款前支付总金额，单位为分。退款率 = 已退款订单数 / 支付订单数。'
const shopId = z.string().regex(/^\d{5}$/)
const jobInput = z.object({ jobId: z.string().uuid() })
const text = (value: string) => ({ content: [{ type: 'text' as const, text: value }] })

export async function createLab(origin: string, path = ':memory:', delay = 3000) {
  const oauth = demoOAuth(origin)
  const catalog = await loadSkills(fileURLToPath(new URL('../skills/public/', import.meta.url)))
  const db = jobs(path, delay)
  const client = readFileSync(new URL('../client.js', import.meta.url), 'utf8')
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
    const server = new McpServer(
      { name: 'ai-lab-commerce', version: '0.1.0' },
      {
        instructions: '先使用 list_shops 选择店铺。生成报告后通过任务接口或 get_report_job 查询。',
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
    if (canGenerate) {
      server.registerTool(
        'generate_report',
        {
          description:
            '提交异步经营报告，同一请求重试复用幂等键。返回 jobId 时用 get_report_job 查询。',
          inputSchema: z.object({ shopId, idempotencyKey: z.string().min(1).max(128) }),
        },
        async (args) => {
          const metrics = await read(`/shops/${args.shopId}/metrics`)
          return summary(db.create(user, args.idempotencyKey, metrics))
        },
      )
      server.registerTool(
        'cancel_report_job',
        { description: '取消自己的报告作业', inputSchema: jobInput },
        ({ jobId }) => summary(db.cancel(user, jobId)),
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
  app.get('/client.js', (c) =>
    c.body(client, 200, { 'Content-Type': 'text/javascript; charset=utf-8' }),
  )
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
    if (c.req.path !== '/mcp') return c.notFound()
    return handler.fetch(c.req.raw, {
      authInfo: {
        clientId: principal.clientId,
        scopes: principal.scopes,
        token: token?.slice(7) ?? '',
        resource: new URL(`${origin}/mcp`),
        extra: { user: principal.user },
      },
    })
  })
  return {
    app,
    async close() {
      await handler.close()
      db.close()
    },
  }
}
