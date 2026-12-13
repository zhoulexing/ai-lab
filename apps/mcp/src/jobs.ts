import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'

const metrics = z.object({
  shopId: z.string(),
  gmvFen: z.number(),
  paid: z.number(),
  refunds: z.number(),
})
export const simulation = z.object({
  durationSeconds: z.union([z.literal(3), z.literal(15), z.literal(600)]).optional(),
  simulateFailure: z.boolean().optional(),
})
const job = z.object({
  id: z.string(),
  shop: z.string(),
  created: z.number(),
  updated: z.number(),
  status: z.enum(['working', 'completed', 'cancelled', 'failed']),
  report: z.string().nullable(),
  duration: z.number(),
})
export type Job = z.infer<typeof job>

// A deterministic, server-only workflow. Its rules are never registered as resources.
function loadRule(file: string | URL) {
  const block = readFileSync(file, 'utf8').match(/^```json\s*([\s\S]*?)^```/m)?.[1]
  if (!block) throw Error('服务端 Skill 缺少 JSON 规则')
  return z.object({ refundRateThreshold: z.number().min(0).max(1) }).parse(JSON.parse(block))
}
function diagnose(input: unknown, threshold: number) {
  const { shopId, gmvFen, paid, refunds } = metrics.parse(input)
  const rate = paid === 0 ? 0 : refunds / paid
  return [
    `# 店铺 ${shopId} 经营报告`,
    `支付金额 ¥${(gmvFen / 100).toFixed(2)}，支付订单 ${paid} 笔，退款 ${refunds} 笔。`,
    `退款率 ${(rate * 100).toFixed(1)}%。${rate > threshold ? '建议检查退款商品与售后原因。' : '暂无退款异常。'}`,
  ].join('\n\n')
}
export function jobs(path: string, delay = 3000, privateFile?: string) {
  const rule = loadRule(
    privateFile ?? new URL('../skills/internal/diagnose/SKILL.md', import.meta.url),
  )
  const db = new DatabaseSync(path)
  db.exec(`CREATE TABLE IF NOT EXISTS reports (
   id TEXT PRIMARY KEY, owner TEXT NOT NULL, shop TEXT NOT NULL, request TEXT NOT NULL,
   snapshot TEXT NOT NULL, created INTEGER NOT NULL, updated INTEGER NOT NULL,
   status TEXT NOT NULL, report TEXT, UNIQUE(owner,request)
 )`)
  // Preserve pre-existing rows. Only explicit per-job overrides survive a change of lab defaults.
  if (
    !db
      .prepare('PRAGMA table_info(reports)')
      .all()
      .some((c) => c.name === 'durationMs')
  )
    db.exec('ALTER TABLE reports ADD COLUMN durationMs INTEGER')
  const listeners = new Set<(owner: string, job: Job) => void>()
  const lookup = db.prepare('SELECT * FROM reports WHERE owner=? AND id=?')
  const due = db.prepare(
    "SELECT id,owner,snapshot FROM reports WHERE status='working' AND created+COALESCE(durationMs,?)<=?",
  )
  const finish = db.prepare(
    "UPDATE reports SET status=?,report=?,updated=? WHERE owner=? AND id=? AND status='working'",
  )
  function parse(row: Record<string, unknown>) {
    return job.parse({ ...row, duration: row.durationMs ?? delay })
  }
  function get(user: string, id: string) {
    const record = lookup.get(user, id)
    if (!record) throw Error('任务不存在或无权访问')
    return parse(record)
  }
  function settle(
    user: string,
    id: string,
    status: Exclude<Job['status'], 'working'>,
    report: string | null = null,
  ) {
    const changed = finish.run(status, report, Date.now(), user, id).changes
    const current = get(user, id)
    if (changed) for (const listener of listeners) listener(user, current)
    return current
  }
  const timer = setInterval(() => {
    for (const row of due.all(delay, Date.now())) {
      let report: string | null = null
      try {
        const snapshot = JSON.parse(String(row.snapshot))
        if (!snapshot.simulateFailure) report = diagnose(snapshot, rule.refundRateThreshold)
      } catch {
        /* A malformed snapshot fails only that job. */
      }
      settle(String(row.owner), String(row.id), report ? 'completed' : 'failed', report)
    }
  }, 100)
  timer.unref()
  return {
    get,
    list(user: string) {
      return db
        .prepare('SELECT * FROM reports WHERE owner=? ORDER BY created DESC')
        .all(user)
        .map((row) => {
          const j = parse(row)
          return {
            id: j.id,
            shop: j.shop,
            created: j.created,
            duration: j.duration,
            status: j.status,
          }
        })
    },
    subscribe(listener: (owner: string, job: Job) => void) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    create(user: string, key: string, input: unknown, options: z.infer<typeof simulation> = {}) {
      const snapshot = metrics.parse(input)
      const encoded = JSON.stringify({
        ...snapshot,
        ...(options.simulateFailure ? { simulateFailure: true } : {}),
      })
      const duration = options.durationSeconds ? options.durationSeconds * 1000 : null
      const now = Date.now()
      db.prepare(`INSERT INTO reports (id,owner,shop,request,snapshot,created,updated,status,report,durationMs)
        VALUES (?,?,?,?,?,?,?,'working',NULL,?) ON CONFLICT(owner,request) DO NOTHING`).run(
        randomUUID(),
        user,
        snapshot.shopId,
        key,
        encoded,
        now,
        now,
        duration,
      )
      const row = db.prepare('SELECT * FROM reports WHERE owner=? AND request=?').get(user, key)
      if (
        !row ||
        row.shop !== snapshot.shopId ||
        row.durationMs !== duration ||
        !!JSON.parse(String(row.snapshot)).simulateFailure !== !!options.simulateFailure
      )
        throw Error('同一幂等键不能用于不同请求')
      return parse(row)
    },
    cancel(user: string, id: string) {
      return settle(user, id, 'cancelled')
    },
    close() {
      clearInterval(timer)
      listeners.clear()
      db.close()
    },
  }
}
export type Jobs = ReturnType<typeof jobs>
