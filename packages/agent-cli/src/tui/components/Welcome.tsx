import { homedir } from 'node:os'
import { Box, Text } from 'ink'
import type { TUIState } from '../state/types.js'
import { colors, plain } from '../theme/index.js'

export function Welcome({ info, wide }: { info: TUIState['info']; wide: boolean }) {
  const cwd = process.cwd().replace(homedir(), '~')
  return (
    <Box borderStyle="round" borderColor={colors.accent} paddingX={2} paddingY={1} gap={2}>
      <Box flexDirection="column" flexGrow={1} flexBasis={0}>
        <Text color={colors.accent} bold>
          ✳ AI Lab <Text dimColor> / </Text> Agent
        </Text>
        <Text> </Text>
        <Text wrap="truncate-end">
          <Text bold>{plain(info.model)}</Text> <Text dimColor>· {plain(info.provider)}</Text>
        </Text>
        <Text color={colors.muted} wrap="truncate-middle">
          {plain(cwd)}
        </Text>
      </Box>
      {wide && (
        <Box
          flexDirection="column"
          paddingLeft={2}
          borderStyle="single"
          borderColor={colors.muted}
          borderTop={false}
          borderRight={false}
          borderBottom={false}
        >
          <Text bold color={colors.accent}>
            开始对话
          </Text>
          <Text>
            <Text bold>{'/model   '}</Text>选择模型
          </Text>
          <Text>
            <Text bold>{'/resume  '}</Text>恢复会话
          </Text>
          <Text>
            <Text bold>{'/help    '}</Text>查看全部命令
          </Text>
        </Box>
      )}
    </Box>
  )
}
