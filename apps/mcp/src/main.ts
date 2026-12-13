import { mkdirSync } from 'node:fs'
import { serve } from '@hono/node-server'
import { createLab } from './app.js'

const port = Number(process.env.PORT ?? 4310)
if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error('Invalid PORT')
const origin = `http://127.0.0.1:${port}`
mkdirSync('.local', { recursive: true, mode: 0o700 })
const lab = await createLab(origin, '.local/reports.sqlite', 3000, process.env.LAB_PRIVATE_SKILL)
const http = serve({ fetch: lab.app.fetch, hostname: '127.0.0.1', port }, () =>
  console.log(`AI Lab · MCP  ${origin}`),
)
let closing = false
async function stop() {
  if (closing) return
  closing = true
  http.close()
  await lab.close()
}
process.once('SIGTERM', stop)
process.once('SIGINT', stop)
