// 即使工具不响应 signal，也要让调用方及时结束等待。外部操作仍需工具自行取消。
export async function withCancellation<T>(signal: AbortSignal, start: () => T | Promise<T>) {
  signal.throwIfAborted()

  return new Promise<T>((resolve, reject) => {
    const abort = () => reject(signal.reason)
    signal.addEventListener('abort', abort, { once: true })

    async function run() {
      try {
        resolve(await start())
      } catch (error) {
        reject(error)
      } finally {
        signal.removeEventListener('abort', abort)
      }
    }

    void run()
  })
}
