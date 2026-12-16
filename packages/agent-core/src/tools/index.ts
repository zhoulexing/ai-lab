import { createReadTool } from './read/read.js'

export { type AgentTool, defineTool } from './define.js'
export { createReadTool }

interface ToolSelection {
  allowedTools?: readonly string[] | undefined
  disabledTools?: readonly string[] | undefined
}

export function createBuiltinTools(cwd = process.cwd(), selection: ToolSelection = {}) {
  const tools = [createReadTool(cwd)]
  const { allowedTools, disabledTools = [] } = selection

  function lookup(name: string) {
    const tool = tools.find((item) => item.definition.name === name)
    if (!tool) {
      const available = tools.map((item) => item.definition.name).join(', ')
      throw new Error(`未注册的工具，可用工具为 ${available}。`)
    }
    return tool
  }

  // 禁用项也必须校验，避免拼写错误使工具意外开放。空允许列表禁用全部工具。
  const disabled = new Set(disabledTools.map(lookup))
  const selected = allowedTools ? allowedTools.map(lookup) : tools
  return selected.filter((tool) => !disabled.has(tool))
}
