import { isUtf8 } from 'node:buffer'
import { constants } from 'node:fs'
import { open, realpath } from 'node:fs/promises'
import { isAbsolute, relative, resolve, sep } from 'node:path'
import { obj, str } from '@earendil-works/pi-schema'
import { defineTool, ToolInputError } from '../define.js'

const maxBytes = 64 * 1024

// 同时检查请求路径和解析符号链接后的真实路径。
function checkPath(root: string, target: string) {
  const path = relative(root, target)
  if (!path || isAbsolute(path) || path.split(sep).some((part) => part.startsWith('.'))) {
    throw new ToolInputError('只能读取工作目录内的非隐藏文件。')
  }
}

async function readText(path: string, signal: AbortSignal) {
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    if (!(await file.stat()).isFile()) throw new ToolInputError('请选择普通文本文件。')

    // 多读一个字节判断是否超限，即使文件在读取期间增长也不会无限分配内存。
    const data = Buffer.alloc(maxBytes + 1)
    let size = 0
    while (size <= maxBytes) {
      signal.throwIfAborted()
      const { bytesRead } = await file.read(data, size, data.length - size, null)
      if (!bytesRead) break
      size += bytesRead
    }
    if (size > maxBytes) throw new ToolInputError('文件超过 64 KiB，请选择更小的文件。')

    const bytes = data.subarray(0, size)
    if (bytes.includes(0) || !isUtf8(bytes)) throw new ToolInputError('仅支持 UTF-8 文本文件。')
    return bytes.toString('utf8')
  } finally {
    await file.close()
  }
}

export function createReadTool(cwd = process.cwd()) {
  const directory = resolve(cwd)
  return defineTool({
    name: 'Read',
    description: '用相对路径读取工作目录内的 UTF-8 文本文件。仅限非隐藏文件，最大 64 KiB。',
    parameters: obj({ path: str({ minLength: 1, description: '相对路径，例如 README.md' }) }),
    async execute({ path }, { signal }) {
      signal.throwIfAborted()
      if (isAbsolute(path)) throw new ToolInputError('请使用相对于工作目录的路径。')
      const root = await realpath(directory)
      const target = resolve(root, path)
      checkPath(root, target)
      try {
        const actual = await realpath(target)
        checkPath(root, actual)
        const content = await readText(actual, signal)
        return { path, content }
      } catch (error) {
        signal.throwIfAborted()
        if (error instanceof ToolInputError) throw error
        throw new ToolInputError('无法读取文件，请检查路径和访问权限。')
      }
    },
  })
}
