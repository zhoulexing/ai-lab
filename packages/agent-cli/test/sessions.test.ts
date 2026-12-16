import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { sessionStore } from '../src/sessions.js'

const id = crypto.randomUUID()
let home: string
let file: string

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'sessions-'))
  vi.stubEnv('AI_LAB_HOME', home)
  file = join(home, 'sessions', `${id}.json`)
})
afterEach(() => {
  vi.unstubAllEnvs()
  rmSync(home, { recursive: true, force: true })
})

it('会话只对当前用户可读，不允许旧进程覆盖新历史', () => {
  const a = sessionStore(id)
  const b = sessionStore(id)
  a.save([])
  if (process.platform !== 'win32') expect(statSync(file).mode & 0o777).toBe(0o600)
  expect(b.load()).toEqual([])
  a.save([{ role: 'user', content: 'new', timestamp: 1 }])
  expect(() => b.save([])).toThrow('修改')
  expect(b.load()).toMatchObject([{ content: 'new' }])
})

it('拒绝路径穿越、缺失、跨工作目录和损坏的会话', () => {
  expect(() => sessionStore('../invalid')).toThrow()
  const store = sessionStore(id)
  expect(() => store.load()).toThrow('不存在')
  store.save([])
  const data = JSON.parse(readFileSync(file, 'utf8'))
  writeFileSync(file, JSON.stringify({ ...data, cwd: '/another/path' }))
  expect(() => store.load()).toThrow('工作目录')
  writeFileSync(file, 'broken')
  expect(() => store.load()).toThrow('损坏')
})
