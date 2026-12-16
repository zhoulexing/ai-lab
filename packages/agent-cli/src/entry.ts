import { fileURLToPath } from 'node:url'

// 源码调试和构建产物使用各自配套的 CLI，始终由当前 Node 可执行文件启动。
export function cliArguments() {
  const here = import.meta.url
  if (here.endsWith('.ts')) {
    return [
      '--conditions=@ai-lab/source',
      '--import',
      import.meta.resolve('tsx/esm'),
      fileURLToPath(new URL('./main.ts', here)),
    ]
  }
  return [fileURLToPath(new URL('./main.js', here))]
}
