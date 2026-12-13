import { randomUUID } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'

const metrics = z.object({
  shopId: z.string(),
  gmvFen: z.number(),
  paid: z.number(),
  refunds: z.number(),
})
const job = z.object({
  id: z.string(),
  shop: z.string(),
  created: z.number(),
  updated: z.number(),
  status: z.enum(['working', 'completed', 'cancelled']),
  report: z.string().nullable(),
})
export type Job = z.infer<typeof job>

// Example of an internal, deterministic workflow. Never register its files as MCP resources.
function diagnose(input: unknown) {
  const { shopId, gmvFen, paid, refunds } = metrics.parse(input)
  const rate = paid === 0 ? 0 : refunds / paid
  return [
    `# 店铺 ${shopId} 经营报告`,
    `支付金额 ¥${(gmvFen / 100).toFixed(2)}，支付订单 ${paid} 笔，退款 ${refunds} 笔。`,
    `退款率 ${(rate * 100).toFixed(1)}%。${rate > 0.05 ? '建议检查退款商品与售后原因。' : '暂无退款异常。'}`,
  ].join('\n\n')
}
export function jobs(path: string, delay = 3000) {
  const db = new DatabaseSync(path)
  db.exec(`CREATE TABLE IF NOT EXISTS reports (
   id TEXT PRIMARY KEY, owner TEXT NOT NULL, shop TEXT NOT NULL, request TEXT NOT NULL,
   snapshot TEXT NOT NULL, created INTEGER NOT NULL, updated INTEGER NOT NULL,
   status TEXT NOT NULL, report TEXT, UNIQUE(owner,request)
 )`)
  const lookup = db.prepare('SELECT * FROM reports WHERE owner=? AND id=?')
  const due = db.prepare("SELECT id,snapshot FROM reports WHERE status='working' AND created<=?")
  const complete = db.prepare(
    "UPDATE reports SET status='completed',report=?,updated=? WHERE id=? AND status='working'",
  )
  const timer = setInterval(() => {
    for (const row of due.all(Date.now() - delay)) {
      const text = diagnose(JSON.parse(String(row.snapshot)))
      complete.run(text, Date.now(), String(row.id))
    }
  }, 100)
  timer.unref()
  function get(user: string, id: string) {
    const record = lookup.get(user, id)
    if (!record) throw Error('任务不存在或无权访问')
    return job.parse(record)
  }
  return {
    get,
    create(user: string, key: string, input: unknown) {
      const snapshot = metrics.parse(input)
      const now = Date.now()
      db.prepare(
        "INSERT INTO reports VALUES (?,?,?,?,?,?,?,'working',NULL) ON CONFLICT(owner,request) DO NOTHING",
      ).run(randomUUID(), user, snapshot.shopId, key, JSON.stringify(snapshot), now, now)
      const record = job.parse(
        db.prepare('SELECT * FROM reports WHERE owner=? AND request=?').get(user, key),
      )
      if (record.shop !== snapshot.shopId) throw Error('同一幂等键不能用于不同店铺')
      return record
    },
    cancel(user: string, id: string) {
      db.prepare(
        "UPDATE reports SET status='cancelled',updated=? WHERE owner=? AND id=? AND status='working'",
      ).run(Date.now(), user, id)
      return get(user, id)
    },
    close() {
      clearInterval(timer)
      db.close()
    },
  }
}
export type Jobs = ReturnType<typeof jobs>
