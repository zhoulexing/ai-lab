// 仅由测试子进程预加载。拦截所有网络请求，用输入中的用户轮数验证上下文。
globalThis.fetch = async (_url, init) => {
  const request = JSON.parse(init.body)
  const users = request.input.filter((item) => item.role === 'user')
  if (JSON.stringify(users.at(-1)).includes('WAIT')) {
    return new Promise((_, reject) => {
      init.signal.throwIfAborted()
      init.signal.addEventListener('abort', () => reject(init.signal.reason), { once: true })
    })
  }

  const text = `收到第 ${users.length} 轮`
  const item = { type: 'message', id: 'msg_local', role: 'assistant', content: [] }
  const part = { type: 'output_text', text }
  const events = [
    { type: 'response.output_item.added', item },
    { type: 'response.output_text.delta', delta: text },
    { type: 'response.output_item.done', item: { ...item, content: [part] } },
    { type: 'response.completed', response: { status: 'completed', output: [] } },
  ]
  const data = events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join('')
  return new Response(data, { headers: { 'Content-Type': 'text/event-stream' } })
}
