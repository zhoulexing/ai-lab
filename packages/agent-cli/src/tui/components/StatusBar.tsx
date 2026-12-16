import { Box, Text } from 'ink'
import type { TUIState } from '../state/types.js'
import { colors, plain } from '../theme/index.js'

export function StatusBar({
  state,
  columns,
  offset,
}: {
  state: TUIState
  columns: number
  offset: number
}) {
  const { info, usage, estimate, contextWindow, contextTokens } = state
  const percent = contextWindow && (contextTokens / contextWindow) * 100
  const context = percent
    ? percent < 1
      ? '<1%'
      : `${Math.round(percent)}%`
    : `${contextTokens} tokens`
  const cost = estimate ? ` · ≈$${estimate.toFixed(4)}` : ''
  const hint = offset ? `↑ ${offset} 行 · PgDn 返回` : '/ 命令'
  return (
    <Box justifyContent="space-between" height={1} gap={1}>
      <Text color={colors.muted} wrap="truncate-end">
        <Text color={colors.accent}>{plain(info.model)}</Text>
        {state.debug && ' · 详情'}
        {columns >= 52 && ` · ${info.tools.length} 工具`}
        {columns >= 72 && contextTokens > 0 && ` · 上下文 ${context}`}
        {` · ${usage.totalTokens + state.pendingTokens} tokens`}
        {cost}
      </Text>
      {columns >= 40 && (
        <Box flexShrink={0}>
          <Text color={colors.muted}>{hint}</Text>
        </Box>
      )}
    </Box>
  )
}
