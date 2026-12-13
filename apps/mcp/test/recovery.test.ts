import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { jobs } from '../src/jobs.js'

it('resumes working jobs after reopening SQLite and preserves cancellations', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ai-lab-report-'))
  const file = join(dir, 'test.sqlite')
  const data = { shopId: '10001', paid: 3, gmvFen: 15700, refunds: 1 }
  let db = jobs(file, 60_000)
  try {
    const first = db.create('alice', 'one', data)
    const second = db.create('alice', 'two', data)
    const long = db.create('alice', 'long', data, { durationSeconds: 600 })
    db.cancel('alice', second.id)
    db.close()
    db = jobs(file, 0)
    expect(db.create('alice', 'one', data).id).toBe(first.id)
    await expect.poll(() => db.get('alice', first.id).report).toContain('33.3%')
    expect(db.get('alice', long.id)).toMatchObject({ duration: 600000, status: 'working' })
    expect(() => db.create('alice', 'long', data, { durationSeconds: 3 })).toThrow()
    expect(db.get('alice', second.id).status).toBe('cancelled')
    expect(db.cancel('alice', first.id).status).toBe('completed')
  } finally {
    db.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

it('uses only the configured server-side threshold and never returns the private instructions', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ai-lab-private-'))
  const file = join(dir, 'SKILL.md')
  writeFileSync(file, 'server-only-example\n```json\n{"refundRateThreshold":0.8}\n```')
  const db = jobs(':memory:', 0, file)
  try {
    const j = db.create('alice', 'example', { shopId: '10001', paid: 3, gmvFen: 15700, refunds: 1 })
    await expect.poll(() => db.get('alice', j.id).report).toContain('暂无退款异常')
    expect(db.get('alice', j.id).report).not.toContain('server-only-example')
  } finally {
    db.close()
    rmSync(dir, { recursive: true, force: true })
  }
})
