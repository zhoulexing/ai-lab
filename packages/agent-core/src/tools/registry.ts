import type { AgentTool } from './define.js'

export function registerTools(tools: readonly AgentTool[]) {
  const byName = new Map<string, AgentTool>()

  for (const tool of tools) {
    const { name } = tool.definition
    if (!name.trim()) throw new Error('工具名不能为空')
    if (byName.has(name)) throw new Error(`工具名重复：${name}`)
    byName.set(name, tool)
  }

  return {
    definitions: tools.map((tool) => tool.definition),
    find: (name: string) => byName.get(name),
  }
}

export type ToolRegistry = ReturnType<typeof registerTools>
