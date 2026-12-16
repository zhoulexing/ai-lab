import { builtinModels } from '@earendil-works/pi-ai/providers/all'
import { listSessions } from '../../sessions.js'
import { readSettings } from '../../settings.js'
import type { Choice, TUIState } from '../state/types.js'

const descriptions = {
  '/help': '查看命令与快捷键',
  '/model': '切换模型，开始新会话',
  '/resume': '恢复当前目录的会话',
  '/new': '开始新会话，保留屏幕记录',
  '/clear': '清屏并开始新会话',
  '/session': '显示会话 ID 与工作目录',
  '/tools': '查看已启用的工具',
  '/usage': '查看本次连接用量',
  '/debug': '展开或收起工具详情',
  '/exit': '退出 AI Lab',
}

export const commands: Choice[] = Object.entries(descriptions).map(([value, hint]) => ({
  value,
  label: value,
  hint,
}))

export function modelChoices(current: string) {
  const settings = readSettings()
  const catalog = builtinModels()
  return Object.entries(settings.providers).flatMap(([provider, config]) => {
    const ids = config.models ?? catalog.getModels(provider).map((model) => model.id)
    return [...new Set(ids)].map((id) => {
      const value = `${provider}/${id}`
      const hint = [value === current && '当前', value === settings.defaultModel && '默认']
        .filter(Boolean)
        .join(' · ')
      return { value, label: value, hint }
    })
  })
}

export function sessionChoices() {
  return listSessions().map(({ id, title, modified }) => ({
    value: id,
    label: title,
    hint: `${new Date(modified).toLocaleString('zh-CN')} · ${id.slice(0, 8)}`,
  }))
}

export function usageText({ usage, estimate }: TUIState) {
  const cost = estimate ? ` · 预估 $${estimate.toFixed(5)}` : ''
  return [
    `本次连接共 ${usage.totalTokens} tokens${cost}`,
    `输入 ${usage.input} · 输出 ${usage.output} · 缓存读取 ${usage.cacheRead} · 缓存写入 ${usage.cacheWrite}`,
  ].join('\n')
}
