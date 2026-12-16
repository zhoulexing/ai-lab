import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { contentText } from '@earendil-works/pi-ai'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { createBuiltinTools, createReadTool } from '../src/index.js'
import { executeTool } from '../src/tools/executor.js'
import { registerTools } from '../src/tools/registry.js'

let dir: string
let root: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'agent-read-'))
  root = join(dir, 'project')
  mkdirSync(root)
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

async function read(path: string, signal = new AbortController().signal) {
  const tools = registerTools([createReadTool(root)])
  const result = await executeTool(
    tools,
    {
      type: 'toolCall',
      name: 'Read',
      id: 'read-1',
      arguments: { path },
    },
    signal,
  )
  return { isError: result.isError, text: contentText(result.content) }
}

it('通过工具执行器读取 UTF-8 文件，保留中文、换行和空文件', async () => {
  mkdirSync(join(root, 'docs'))
  const path = 'docs/示例 文本.md'
  for (const content of ['第一行\n第二行🌱\n', '', 'a'.repeat(64 * 1024)]) {
    writeFileSync(join(root, path), content)
    const result = await read(path)
    expect(result.isError).toBe(false)
    expect(JSON.parse(result.text)).toEqual({ path, content })
  }
})

it('拒绝绝对路径、越界、隐藏文件及指向目录外的符号链接', async () => {
  const outside = join(dir, 'outside.txt')
  writeFileSync(outside, 'private-value')
  writeFileSync(join(root, '.env'), 'private-value')
  symlinkSync(outside, join(root, 'link.txt'))
  symlinkSync(dir, join(root, 'linked-dir'), 'dir')
  for (const path of [outside, '../outside.txt', '.env', 'link.txt', 'linked-dir/outside.txt']) {
    const result = await read(path)
    expect(result.isError).toBe(true)
    expect(result.text).not.toContain('private-value')
    expect(result.text).not.toContain(dir)
  }
})

it('缺失、目录、超长、二进制和编码错误会返回可读的工具错误', async () => {
  mkdirSync(join(root, 'docs'))
  expect((await read('missing')).text).toContain('无法读取')
  expect((await read('docs')).text).toContain('普通文本文件')
  writeFileSync(join(root, 'large'), 'x'.repeat(64 * 1024 + 1))
  expect((await read('large')).text).toContain('64 KiB')
  for (const data of [Buffer.from([0]), Buffer.from([255])]) {
    writeFileSync(join(root, 'binary'), data)
    expect((await read('binary')).text).toContain('UTF-8')
  }
})

it('已取消的调用直接停止', async () => {
  await expect(read('missing', AbortSignal.abort())).rejects.toMatchObject({ name: 'AbortError' })
})

it('内置工具绑定调用方选择的工作目录，读取时不依赖 CLI', async () => {
  writeFileSync(join(root, 'README.md'), '项目说明')
  const tools = registerTools(createBuiltinTools(root, { allowedTools: ['Read'] }))
  const result = await executeTool(
    tools,
    { type: 'toolCall', id: 'one', name: 'Read', arguments: { path: 'README.md' } },
    AbortSignal.timeout(5000),
  )
  expect(result.isError).toBe(false)
  expect(JSON.parse(contentText(result.content))).toEqual({
    path: 'README.md',
    content: '项目说明',
  })
})

it('内置工具只注册允许且未被禁用的工具，拒绝未知工具名', () => {
  expect(createBuiltinTools(root, { allowedTools: [] })).toEqual([])
  expect(createBuiltinTools(root, { allowedTools: ['Read'], disabledTools: ['Read'] })).toEqual([])
  expect(() => createBuiltinTools(root, { disabledTools: ['Unknown'] })).toThrow('未注册')
})
