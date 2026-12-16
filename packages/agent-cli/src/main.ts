import { bootstrap } from './bootstrap.js'
import { help, parseCommand } from './config.js'
import { print, writeMessage } from './exec/print.js'
import { serve } from './exec/stream.js'

const args = process.argv.slice(2)

async function main() {
  if (args[0] === '--help' || args[0] === '-h') {
    console.log(help)
    return
  }
  const command = parseCommand(args)
  if (command.stream) return serve(command.options)
  if (command.interactive && process.stdin.isTTY && process.stdout.isTTY) {
    const { startTUI } = await import('./tui/index.js')
    return startTUI(command.options)
  }

  const runtime = await bootstrap(command.options)
  await print(runtime, command.prompts, command.output)
}

main().catch((error: unknown) => {
  const text = error instanceof Error ? error.message : 'Agent 启动失败。'
  if (
    args.includes('--output-format=stream-json') ||
    args[args.indexOf('--output-format') + 1] === 'stream-json'
  )
    writeMessage({ type: 'error', error: text })
  else console.error(text)
  process.exitCode = 1
})
