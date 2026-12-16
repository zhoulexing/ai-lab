import { Text, useAnimation } from 'ink'
import type { TUIState } from '../state/types.js'
import { colors } from '../theme/index.js'

const frames = ['·', '✢', '✳', '✶', '✻', '✽', '✻', '✶', '✳', '✢']
const labels = {
  idle: '',
  thinking: '思考中',
  retrying: '重试中',
  streaming: '生成中',
  tool: '正在执行工具',
  loading: '加载会话',
}

export function Thinking({ status }: { status: TUIState['status'] }) {
  const { frame, time } = useAnimation({ interval: 110 })
  return (
    <Text color={colors.accent} wrap="truncate-end">
      {frames[frame % frames.length]} {labels[status]}…{' '}
      <Text dimColor>
        {Math.floor(time / 1000)}s {status !== 'loading' && 'Esc 中断'}
      </Text>
    </Text>
  )
}
