import { Box, Text } from 'ink'
import stringWidth from 'string-width'
import { graphemes } from '../hooks/useInputHistory.js'
import { colors } from '../theme/index.js'

export function promptLines(before: string, after: string, width: number, limit: number) {
  const lines = ['']
  let column = 0
  let cursorRow = 0
  let cursorColumn = 0
  function add(char: string, selected = false) {
    const size = stringWidth(char)
    if (char === '\n' || column + size > width) {
      lines.push('')
      column = 0
    }
    if (char === '\n') return
    if (selected) {
      cursorRow = lines.length - 1
      cursorColumn = column
    }
    lines[lines.length - 1] += char
    column += size
  }
  for (const char of graphemes(before)) add(char)
  const [first, ...rest] = graphemes(after)
  add(first && first !== '\n' ? first : ' ', true)
  if (first === '\n') add(first)
  for (const char of rest) add(char)
  const start = Math.max(0, cursorRow - limit + 1)
  return { lines: lines.slice(start, start + limit), row: cursorRow - start, column: cursorColumn }
}

export function PromptInput({ lines, empty }: { lines: string[]; empty: boolean }) {
  return (
    <Box borderStyle="single" borderColor={colors.muted} borderLeft={false} borderRight={false}>
      <Text bold color={colors.accent}>
        ❯{' '}
      </Text>
      <Text wrap="truncate-end">
        {lines.join('\n')}
        {empty && <Text dimColor>输入问题，或键入 / 查看命令</Text>}
      </Text>
    </Box>
  )
}
