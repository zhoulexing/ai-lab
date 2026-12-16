import { parseArgs } from 'node:util'
import { optionSchema } from './exec/protocol.js'

export const help = `AI Lab · Agent CLI

  agent                                  进入交互终端，输入 / 查看命令
  agent -p "问题"                        输出最终回答
  agent exec --json "问题"               输出结果 JSON
  agent -p --input-format stream-json --output-format stream-json

  --model <id>             模型 ID 或 服务商/模型 ID
  --provider <id>          服务商名，默认读取 config.json
  --system-prompt <text>   系统提示词
  --max-turns <n>          每轮最多执行的模型步骤数，默认 8
  --max-retries <n>        每步失败后最多重试 0 到 10 次，默认 2，0 关闭
  --allowed-tools <list>   只启用指定工具，多个名称用逗号分隔
  --disabled-tools <list>  禁用指定工具，优先于允许列表，例如 --disabled-tools Read
  --resume <id>            恢复当前工作目录的会话
  --no-session-persistence 不保存本次对话
  --output-format <mode>   text、json 或 stream-json

内置工具 Read 默认启用，读取的文件内容会发送给模型服务商。
默认模型和服务商来自 ~/.ai-lab/config.json。会话默认保存在 ~/.ai-lab/sessions。`

export function parseCommand(argv: string[]) {
  const exec = argv[0] === 'exec'
  const { values, positionals } = parseArgs({
    args: exec ? argv.slice(1) : argv,
    allowPositionals: true,
    options: {
      print: { type: 'boolean', short: 'p' },
      json: { type: 'boolean' },
      provider: { type: 'string' },
      model: { type: 'string' },
      'system-prompt': { type: 'string' },
      'allowed-tools': { type: 'string' },
      'disabled-tools': { type: 'string', multiple: true },
      'max-turns': { type: 'string' },
      'max-retries': { type: 'string' },
      resume: { type: 'string' },
      'no-session-persistence': { type: 'boolean' },
      'input-format': { type: 'string' },
      'output-format': { type: 'string' },
    },
  })
  const output = values.json ? 'json' : (values['output-format'] ?? 'text')
  if (output !== 'text' && output !== 'json' && output !== 'stream-json') {
    throw new Error('不支持的输出格式。')
  }
  const stream = values['input-format'] === 'stream-json'
  if (values['input-format'] && (!stream || output !== 'stream-json' || positionals.length)) {
    throw new Error('流式输入需配合 stream-json 输出，问题从标准输入读取。')
  }

  const retries = values['max-retries']
  if (retries !== undefined && (!/^\d+$/.test(retries) || Number(retries) > 10)) {
    throw new Error('--max-retries 必须是 0 到 10 之间的整数。')
  }
  const parsed = optionSchema.safeParse({
    maxRetries: retries === undefined ? undefined : Number(retries),
    provider: values.provider,
    model: values.model,
    systemPrompt: values['system-prompt'],
    maxTurns: values['max-turns'] === undefined ? undefined : Number(values['max-turns']),
    resume: values.resume,
    persistSession: values['no-session-persistence'] ? false : undefined,
    allowedTools: values['allowed-tools']?.split(','),
    disabledTools: values['disabled-tools']?.flatMap((list) => list.split(',')),
  })
  if (!parsed.success) throw new Error('参数无效，请检查模型名、会话 ID、工具列表和最大轮数。')

  // 只传递显式提供的命令行参数，它们优先于首条协议消息。
  const options = Object.fromEntries(
    Object.entries(parsed.data).filter(([, value]) => value !== undefined),
  )
  const interactive = !exec && !values.print && !positionals.length && output === 'text'
  return { options: optionSchema.parse(options), interactive, stream, output, prompts: positionals }
}
