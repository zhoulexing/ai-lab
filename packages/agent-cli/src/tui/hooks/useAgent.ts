import { useEffect, useReducer, useRef } from 'react'
import { bootstrap, type Runtime } from '../../bootstrap.js'
import type { RuntimeOptions, Send } from '../../exec/protocol.js'
import { initialState, reducer } from '../state/reducer.js'

export function useAgent(initial: Runtime, options: RuntimeOptions) {
  const [state, dispatch] = useReducer(reducer, initial, initialState)
  const runtime = useRef(initial)
  const active = useRef<AbortController | null>(null)
  useEffect(() => () => active.current?.abort(), [])

  async function run(prompt: string) {
    if (active.current) return
    const controller = new AbortController()
    active.current = controller
    dispatch({ type: 'start', prompt })
    const start = Date.now()
    // 合并同一帧内的文本增量。工具消息和最终结果必须排在此前的文本之后。
    let buffer = ''
    let timer: ReturnType<typeof setTimeout> | undefined
    function flush() {
      clearTimeout(timer)
      timer = undefined
      if (!buffer) return
      dispatch({
        type: 'event',
        message: { type: 'assistant', content: buffer },
        elapsed: Date.now() - start,
      })
      buffer = ''
    }
    const send: Send = (message) => {
      if (message.type === 'assistant') {
        buffer += message.content
        timer ??= setTimeout(flush, 32)
        return
      }
      flush()
      dispatch({ type: 'event', message, elapsed: Date.now() - start })
    }
    try {
      await runtime.current.run(prompt, controller.signal, send, ({ tokens, cost }) =>
        dispatch({ type: 'modelEnd', tokens, cost }),
      )
    } finally {
      flush()
      active.current = null
    }
  }

  async function switchSession(command: string, value?: string) {
    dispatch({ type: 'loading' })
    const { provider, model } = runtime.current.info
    const next = await bootstrap({
      ...options,
      provider: command === '/model' && value?.includes('/') ? undefined : provider,
      model: command === '/model' ? value : model,
      resume: command === '/resume' ? value : undefined,
    })
    runtime.current = next
    dispatch({ type: 'switch', runtime: next, keep: command === '/new' })
  }

  return { state, dispatch, run, switchSession, interrupt: () => active.current?.abort() }
}
