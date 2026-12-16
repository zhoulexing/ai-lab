import { stripVTControlCharacters } from 'node:util'
import chalk from 'chalk'

export const colors = {
  accent: '#EE956F',
  user: '#8EC5FF',
  success: '#83C99D',
  muted: '#9096A4',
  error: '#FF8484',
}

export const accent = chalk.hex(colors.accent)
export const muted = chalk.hex(colors.muted)

// 终端控制序列只能由界面生成。保留换行，避免工具响应移动光标或改写终端。
export function plain(text: string) {
  return stripVTControlCharacters(text)
    .replaceAll('\t', '  ')
    .replace(/[^\P{Cc}\n]/gu, '')
}
