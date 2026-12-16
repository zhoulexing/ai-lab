import { Box, Text } from 'ink'
import type { Choice } from '../state/types.js'
import { colors, plain } from '../theme/index.js'

export function Select({ items, index, limit }: { items: Choice[]; index: number; limit: number }) {
  const start = Math.max(0, Math.min(index - Math.floor(limit / 2), items.length - limit))
  return (
    <Box flexDirection="column">
      {items.slice(start, start + limit).map((item, i) => {
        const selected = start + i === index
        return (
          <Box key={item.value} height={1}>
            <Text color={selected ? colors.accent : colors.muted}>{selected ? ' ❯ ' : '   '}</Text>
            <Text bold={selected} wrap="truncate-end">
              {plain(item.label)} <Text color={colors.muted}>{plain(item.hint)}</Text>
            </Text>
          </Box>
        )
      })}
    </Box>
  )
}
