import { call, listen, log, read, refresh, rpc, session } from './transport.js'

// A small, deterministic host. It only resumes a waiting turn once per terminal event.
// The lab deliberately has no model dependency.
export function createMonitor(user, render, notice) {
  const rows = new Map()
  const key = `waiting:${user}`
  const saved = JSON.parse(sessionStorage.getItem(key) || '{}')
  let stream,
    retry,
    renew,
    failures = 0,
    paused = false
  const pending = () => [...rows.values()].filter((row) => row.waiting)
  const pushes = () => pending().filter((row) => row.mode === 'sse')
  function update() {
    sessionStorage.setItem(
      key,
      JSON.stringify(
        Object.fromEntries(pending().map((r) => [r.id, { mode: r.mode, turn: r.turn }])),
      ),
    )
    render(
      [...rows.values()].sort((a, b) => b.created - a.created),
      paused,
    )
  }
  function active(row) {
    return row.waiting && rows.get(row.id) === row
  }
  function record(row, event) {
    row.events.push(`${new Date().toLocaleTimeString()}  ${event}`)
    if (row.events.length > 12) row.events.shift()
    update()
  }
  function receive(row, state) {
    if (!active(row)) return
    if (state.status === 'working') {
      if (row.status !== 'working') row.status = 'working'
      update()
      return
    }
    if (!['completed', 'failed', 'cancelled'].includes(state.status)) throw Error('未知任务状态')
    row.waiting = false
    row.status = state.status
    clearTimeout(row.timer)
    row.uri = state.result?.structuredContent?.uri ?? state.uri
    row.resumed = true
    record(row, `宿主恢复会话 · ${state.status}`)
    log('Agent · 恢复会话（规则模拟）', {
      turn: row.turn,
      taskId: row.id,
      status: row.status,
      result: row.uri,
      error: state.error,
      modelCalls: 0,
    })
    if (row.mode === 'sse' && !pushes().length) disconnect()
    if (row.status === 'completed') show(row).catch((e) => notice(e.message))
  }
  async function show(row) {
    row.report =
      row.mode === 'tool'
        ? (await call('get_report_result', { jobId: row.id }, false)).content[0].text
        : await read(row.uri || `report://shop/${row.id}`)
    if (row.resumed && !row.reply) {
      row.reply = `模拟 Agent · 已为店铺 ${row.shop} 取回经营报告。
${row.report.split('\n').filter(Boolean).at(-1)}`
      log('Agent · 返回结果（规则模拟）', { turn: row.turn, reply: row.reply, modelCalls: 0 })
    }
    update()
  }
  async function check(row, reason) {
    if (!active(row)) return
    const state =
      row.mode === 'tool'
        ? (await call('get_report_job', { jobId: row.id }, false)).structuredContent
        : await rpc('tasks/get', { taskId: row.id })
    if (!active(row)) return
    row.checks++
    row.interval = state.pollIntervalMs ?? row.interval
    record(row, `${reason} · ${state.status}`)
    receive(row, state)
  }
  function poll(row, delay) {
    clearTimeout(row.timer)
    row.timer = setTimeout(async () => {
      if (!active(row)) return
      try {
        await check(row, '客户端查询')
        if (active(row)) poll(row, row.interval)
      } catch (e) {
        if (!active(row)) return
        record(row, e.message)
        if (e.status !== 401 && e.status !== 403) poll(row, Math.max(row.interval, 3000))
        else notice(e.message)
      }
    }, delay)
  }
  function disconnect() {
    clearTimeout(retry)
    clearTimeout(renew)
    stream?.abort()
    stream = null
  }
  async function connect(recover = false) {
    disconnect()
    const group = pushes()
    if (paused || !group.length) return
    stream = new AbortController()
    const signal = stream.signal
    try {
      if (recover) await Promise.all(group.map((row) => check(row, '重连补查')))
      if (signal.aborted) return
      const ids = pushes().map((r) => r.id)
      if (!ids.length) return
      if (session().expiry - Date.now() < 30000) await refresh()
      if (signal.aborted) return
      renew = setTimeout(() => connect(true), Math.max(1000, session().expiry - Date.now() - 25000))
      await listen(ids, signal, (state) => {
        if (signal.aborted) return
        if (!state) {
          for (const row of pushes()) record(row, 'SSE 已确认订阅')
          return
        }
        const row = rows.get(state.taskId)
        if (!row || !active(row)) return
        row.pushes++
        record(row, `SSE 推送 · ${state.status}`)
        receive(row, state)
      })
    } catch (e) {
      if (signal.aborted) return
      disconnect()
      for (const row of pushes()) record(row, e.message)
      if (e.status === 401 || e.status === 403) {
        notice(e.message)
        return
      }
      if (++failures >= 3) {
        for (const row of pushes()) {
          row.mode = 'poll'
          record(row, '连接连续失败，切换到 Tasks 轮询')
          poll(row, 0)
        }
      } else retry = setTimeout(() => connect(true), 1500)
    }
  }
  function track(job, mode, turn) {
    const row = {
      ...job,
      mode,
      turn,
      waiting: !!mode,
      checks: 0,
      pushes: 0,
      events: [],
      interval: job.duration >= 60000 ? 10000 : 500,
    }
    rows.set(job.id, row)
    return row
  }
  function restore(history, canGenerate) {
    for (const job of history) {
      const old = saved[job.id]
      const resume = canGenerate && (old || job.status === 'working')
      const row = track(job, resume ? old?.mode || 'sse' : null, old?.turn || job.id.slice(0, 8))
      if (row.waiting && row.mode !== 'sse') poll(row, 0)
    }
    update()
    if (pushes().length) connect(true)
  }
  function start(result, args, mode) {
    const id = result.taskId ?? result.structuredContent.jobId
    if (rows.has(id)) return
    const row = track(
      {
        id,
        shop: args.shopId,
        created: Date.now(),
        duration: args.durationSeconds * 1000,
        status: 'working',
      },
      result.resultType === 'task' ? mode : 'tool',
      id.slice(0, 8),
    )
    record(row, '宿主挂起会话 · 等待后台结果')
    log('Agent · 挂起会话（规则模拟）', {
      turn: row.turn,
      taskId: id,
      shop: row.shop,
      mode: row.mode,
    })
    if (row.mode === 'sse') {
      failures = 0
      connect()
    } else
      poll(row, result.pollIntervalMs ?? result.structuredContent?.pollIntervalMs ?? row.interval)
  }
  return {
    restore,
    start,
    show,
    disconnect,
    toggle() {
      paused = !paused
      failures = 0
      if (paused) disconnect()
      else connect(true)
      for (const row of pushes()) record(row, paused ? '手动断开 · 后台仍执行' : '恢复订阅')
      update()
    },
    async cancel(row) {
      if (row.mode === 'tool') await call('cancel_report_job', { jobId: row.id }, false)
      else await rpc('tasks/cancel', { taskId: row.id })
      await check(row, '取消后确认')
    },
    verify: (row) => check(row, '手动补查'),
  }
}
