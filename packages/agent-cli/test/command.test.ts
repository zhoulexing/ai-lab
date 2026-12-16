import { spawnSync } from 'node:child_process'
import { expect, it } from 'vitest'
import { parseCommand } from '../src/config.js'
import { cliArguments } from '../src/entry.js'

it('无参数进入交互，单次命令可指定内置工具', () => {
  expect(parseCommand([])).toMatchObject({ interactive: true, options: {} })
  expect(
    parseCommand(['exec', '--json', '--allowed-tools', 'Read', '读取 README.md']),
  ).toMatchObject({
    interactive: false,
    output: 'json',
    prompts: ['读取 README.md'],
    options: { allowedTools: ['Read'] },
  })
  expect(() => parseCommand(['--max-turns', '0'])).toThrow()
  expect(() => parseCommand(['--input-format', 'stream-json'])).toThrow()
})

it('允许显式关闭重试并拒绝超出范围或非整数的次数', () => {
  expect(parseCommand(['--max-retries', '0']).options.maxRetries).toBe(0)
  expect(parseCommand(['--max-retries', '10']).options.maxRetries).toBe(10)
  for (const value of ['', '-1', '11', '0.5']) {
    expect(() => parseCommand([`--max-retries=${value}`])).toThrow('--max-retries')
  }
})

it('禁用工具支持逗号分隔和多次传参，拒绝空名称', () => {
  const command = parseCommand(['--disabled-tools', 'One, Two', '--disabled-tools', 'Three'])
  expect(command.options).toEqual({ disabledTools: ['One', 'Two', 'Three'] })
  expect(() => parseCommand(['--disabled-tools', 'Read,'])).toThrow('参数无效')
})

it('无效 JSON 输入在 stdout 上只返回一条结构化错误', () => {
  const run = spawnSync(
    process.execPath,
    [...cliArguments(), '-p', '--input-format', 'stream-json', '--output-format', 'stream-json'],
    {
      input: 'not-json\n',
      encoding: 'utf8',
      timeout: 5000,
    },
  )
  expect(run.status).toBe(1)
  expect(JSON.parse(run.stdout)).toMatchObject({ type: 'error' })
  expect(run.stdout).not.toContain('not-json')
})
