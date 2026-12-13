import { mkdtempSync, rmSync } from 'node:fs'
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
    db.cancel('alice', second.id)
    db.close()
    db = jobs(file, 0)
    expect(db.create('alice', 'one', data).id).toBe(first.id)
    await expect.poll(() => db.get('alice', first.id).report).toContain('33.3%')
    expect(db.get('alice', second.id).status).toBe('cancelled')
    expect(db.cancel('alice', first.id).status).toBe('completed')
  } finally {
    db.close()
    rmSync(dir, { recursive: true, force: true })
  }
})
