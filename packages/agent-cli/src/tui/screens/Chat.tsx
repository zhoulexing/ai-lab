import { Box, Text, useCursor, useWindowSize } from 'ink'
import { useMemo, useState } from 'react'
import { MessageList, messageLines } from '../components/MessageList.js'
import { PromptInput, promptLines } from '../components/PromptInput.js'
import { Select } from '../components/Select.js'
import { StatusBar } from '../components/StatusBar.js'
import { Thinking } from '../components/Thinking.js'
import { Welcome } from '../components/Welcome.js'
import { useKeybindings } from '../hooks/useKeybindings.js'
import type { TUIState } from '../state/types.js'

interface Props {
  state: TUIState
  submit: (text: string) => void
  interrupt: () => void
  toggleDebug: () => void
}

export function Chat({ state, ...controls }: Props) {
  const { rows, columns } = useWindowSize()
  const width = Math.max(4, columns - 2)
  const [scrollback, setScrollback] = useState(0)
  const busy = state.status !== 'idle'
  const { before, after, matches, index } = useKeybindings({
    ...controls,
    busy,
    active: !state.panel,
    reviewing: scrollback > 0,
    scroll(direction) {
      const target = direction ? offset + direction * Math.max(1, height - 1) : 0
      setScrollback(Math.min(maxOffset, Math.max(0, target)))
    },
  })

  const lines = useMemo(
    () => messageLines(state.messages, width, state.debug),
    [state.messages, state.debug, width],
  )
  const prompt = promptLines(before, after, width - 2, Math.max(1, Math.min(5, rows - 8)))
  const menu = Math.min(6, matches.length, Math.max(0, rows - 8))
  // 为输入框、状态栏和菜单预留行数。只渲染当前可见的对话片段。
  const height = Math.max(1, rows - prompt.lines.length - menu - 5)
  const maxOffset = Math.max(0, lines.length - height)
  const offset = Math.min(maxOffset, scrollback)
  const visible = lines.slice(Math.max(0, maxOffset - offset), lines.length - offset)

  // 使用真实光标，让中文输入法的候选框跟随编辑位置。
  const { setCursorPosition } = useCursor()
  setCursorPosition(
    state.panel || busy
      ? undefined
      : {
          x: 3 + prompt.column,
          y: height + 2 + prompt.row,
        },
  )

  if (state.panel) return null
  return (
    <Box flexDirection="column" paddingX={1} height={Math.max(1, rows - 1)}>
      <Box flexDirection="column" height={height} overflow="hidden">
        {height >= lines.length + 8 && <Welcome info={state.info} wide={width >= 64} />}
        <MessageList lines={visible} />
      </Box>
      <Box height={1}>
        {busy ? (
          <Thinking status={state.status} />
        ) : (
          <Text dimColor wrap="truncate-end">
            {menu
              ? '↑↓ 选择 · Tab 补全 · Enter 执行'
              : maxOffset > 0
                ? 'PgUp / PgDn 翻页 · Esc 回到底部'
                : ''}
          </Text>
        )}
      </Box>
      <PromptInput lines={prompt.lines} empty={!before && !after && !busy} />
      {menu > 0 && <Select items={matches} index={index} limit={menu} />}
      <StatusBar state={state} columns={columns} offset={offset} />
    </Box>
  )
}
