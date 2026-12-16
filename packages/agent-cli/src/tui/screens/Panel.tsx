import { Box, Text, useInput, useWindowSize } from 'ink'
import { useState } from 'react'
import { Select } from '../components/Select.js'
import type { Panel as Menu } from '../state/types.js'
import { colors } from '../theme/index.js'

const titles = {
  model: '选择模型 · 切换后开始新会话',
  resume: '恢复会话 · 当前工作目录',
  help: '命令与快捷键',
}

interface Props {
  panel: Menu
  current: string
  close: () => void
  submit: (text: string) => void
}

export function Panel({ panel, current, close, submit }: Props) {
  const { rows } = useWindowSize()
  const { kind, items } = panel
  const limit = Math.max(1, rows - 9)
  const [index, setIndex] = useState(
    Math.max(
      0,
      items.findIndex((item) => item.value === current),
    ),
  )
  useInput((input, key) => {
    if (key.escape || (key.ctrl && input === 'c')) return close()
    if (key.downArrow || key.tab) setIndex((index + 1) % items.length)
    if (key.upArrow) setIndex((index - 1 + items.length) % items.length)
    if (key.pageDown) setIndex(Math.min(items.length - 1, index + limit))
    if (key.pageUp) setIndex(Math.max(0, index - limit))
    if (key.return) {
      const value = items[index]?.value
      close()
      if (value && value !== '/help' && value !== current) {
        submit(kind === 'help' ? value : `/${kind} ${value}`)
      }
    }
  })
  return (
    <Box flexDirection="column" borderStyle="round" borderColor={colors.accent} paddingX={1}>
      <Text bold color={colors.accent} wrap="truncate-end">
        {titles[kind]} {index + 1}/{items.length}
      </Text>
      {kind === 'help' && (
        <>
          <Text dimColor wrap="truncate-end">
            ↑↓ 输入历史 · Ctrl+J 换行 · PgUp/PgDn 翻页
          </Text>
          <Text dimColor wrap="truncate-end">
            Esc 中断 · Ctrl+O 工具详情 · Ctrl+D 退出
          </Text>
        </>
      )}
      <Box marginY={1}>
        <Select items={items} index={index} limit={limit} />
      </Box>
      <Text dimColor wrap="truncate-end">
        ↑↓ 选择 Enter 确认 Esc 返回
      </Text>
    </Box>
  )
}
