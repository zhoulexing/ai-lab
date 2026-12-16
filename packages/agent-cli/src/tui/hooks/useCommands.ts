import { useApp } from 'ink'
import { z } from 'zod'
import { commands, modelChoices, sessionChoices, usageText } from '../commands/index.js'
import type { useAgent } from './useAgent.js'

export function useCommands(agent: ReturnType<typeof useAgent>) {
  const { exit } = useApp()
  const { state, dispatch, run, switchSession } = agent
  const { info } = state

  async function submit(text: string) {
    if (!text || state.status !== 'idle') return
    const [command, value] = text.split(/\s+/)
    const notice = (content: string) => dispatch({ type: 'notice', content })
    try {
      if (!text.startsWith('/')) return await run(text)
      switch (command) {
        case '/help':
          return dispatch({ type: 'panel', panel: { kind: 'help', items: commands } })
        case '/tools':
          return notice(info.tools.join(' · ') || '当前会话未启用工具。')
        case '/session':
          return notice(`${info.sessionId}\n${info.provider}/${info.model} · ${process.cwd()}`)
        case '/usage':
          return notice(usageText(state))
        case '/debug':
          return dispatch({ type: 'debug' })
        case '/model': {
          if (value) return await switchSession(command, value)
          const items = modelChoices(`${info.provider}/${info.model}`)
          if (!items.length) return notice('当前配置没有可选模型。')
          return dispatch({ type: 'panel', panel: { kind: 'model', items } })
        }
        case '/resume': {
          if (value) {
            if (!z.uuid().safeParse(value).success) return notice('用法 /resume <会话 ID>')
            return await switchSession(command, value)
          }
          const items = sessionChoices()
          if (!items.length) return notice('当前工作目录暂无可恢复的会话。')
          return dispatch({ type: 'panel', panel: { kind: 'resume', items } })
        }
        case '/new':
        case '/clear':
          return await switchSession(command)
        case '/exit':
          return exit()
        default:
          return notice('未知命令，输入 /help 查看可用命令。')
      }
    } catch (error) {
      dispatch({ type: 'error', content: error instanceof Error ? error.message : '运行失败' })
    }
  }

  return submit
}
