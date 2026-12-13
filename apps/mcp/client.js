import { createMonitor } from './monitor.js'
import {
  call,
  callback,
  log,
  login,
  logout,
  policy,
  probe,
  random,
  read,
  refresh,
  rpc,
  session,
  snapshot,
} from './transport.js'

const el = (id) => document.getElementById(id)
const node = (tag, text, cls) => {
  const n = document.createElement(tag)
  if (text !== undefined) n.textContent = text
  if (cls) n.className = cls
  return n
}
const json = (v) => JSON.stringify(v, null, 2)
const selected = () => ({ shopId: el('shop').value })
const full = 'shops:read reports:generate'
const canReport = () => session()?.scope.includes('reports:generate')
const added = new Map()
let user,
  monitor,
  retry,
  toolList = [],
  info = {},
  preview
function notice(text = '') {
  el('notice').textContent = text
  el('notice').hidden = !text
}
function click(n, fn) {
  n.onclick = async () => {
    notice()
    try {
      await fn()
    } catch (e) {
      notice(e.message)
    }
  }
}
function button(label, fn) {
  const b = node('button', label)
  click(b, fn)
  return b
}
function tab(id) {
  for (const btn of document.querySelectorAll('[data-tab]')) {
    btn.setAttribute('aria-current', btn.dataset.tab === id)
    el(btn.dataset.tab).hidden = btn.dataset.tab !== id
  }
}
window.addEventListener('trace', ({ detail: { method, data } }) => {
  const item = node('details')
  const head = node('summary')
  head.append(node('time', new Date().toLocaleTimeString()), method)
  item.append(head, node('pre', json(data)))
  el('log').firstElementChild?.removeAttribute('open')
  item.open = true
  el('log').prepend(item)
  if (el('log').childElementCount > 100) el('log').lastElementChild.remove()
  el('log').scrollTop = 0
})
function context() {
  el('context').textContent = json({
    instructions: info.instructions,
    tools: toolList.map(({ name, description, inputSchema }) => ({
      name,
      description,
      inputSchema,
    })),
    attachments: Object.fromEntries(added),
  })
}
async function discover() {
  info = await rpc('server/discover')
  el('instruction').textContent = `instructions · ${info.instructions}`
  toolList = (await rpc('tools/list')).tools
  el('toolCount').textContent = `已发现 ${toolList.length} 个工具 · 点击查看参数`
  el('catalog').replaceChildren(
    ...toolList.map((t) => {
      const item = node('details')
      item.append(
        node('summary', t.name),
        node('p', t.description),
        node('pre', json(t.inputSchema)),
      )
      return item
    }),
  )
  context()
}
function display(source, text, add = true) {
  preview = { source, text }
  el('source').textContent = source
  el('document').textContent = text
  el('include').disabled = !add
}
function explain() {
  el('explain').textContent = {
    tool: '客户端定期调用 get_report_job，完成后通过 get_report_result 取回正文。',
    poll: '客户端按 pollIntervalMs 调用 tasks/get，完成后按资源 URI 读取报告。',
    sse: '多个任务共用一条 SSE 连接。服务端推送状态，断开后可补查并恢复订阅。',
  }[el('mode').value]
}
const labels = { completed: '已完成', working: '执行中', cancelled: '已取消', failed: '执行失败' }
function render(rows, paused) {
  const count = rows.filter((r) => r.waiting).length
  el('count').textContent = count || ''
  el('watch').textContent = count ? `${count} 个会话等待中` : '无等待会话'
  el('offline').disabled = !paused && !rows.some((r) => r.waiting && r.mode === 'sse')
  el('offline').textContent = paused ? '重连并补查' : '断开推送'
  const container = el('history')
  if (!rows.length)
    container.replaceChildren(
      node('p', '提交一份报告后，这里会显示任务 ID、状态、交付方式和恢复时间。'),
    )
  for (const row of rows) {
    if (!row.card) {
      if (container.firstChild?.tagName === 'P') container.replaceChildren()
      row.card = node('div', undefined, 'job')
      container.append(row.card)
    }
    const fingerprint = [
      row.status,
      row.mode,
      row.checks,
      row.pushes,
      row.events.at(-1),
      row.report,
      row.waiting,
    ].join('|')
    if (row.rendered === fingerprint) continue
    row.rendered = fingerprint
    const mode = { tool: 'Tools', sse: 'SSE', poll: '轮询' }[row.mode] || '历史记录'
    const title = node('div', undefined, 'bar')
    title.append(
      node('h3', `${row.shop} · ${mode} · ${new Date(row.created).toLocaleTimeString()}`),
      node('span', labels[row.status], 'badge'),
    )
    const stats = node(
      'p',
      `推送 ${row.pushes} 次　查询 ${row.checks} 次　${row.resumed ? '已恢复会话' : row.waiting ? '已挂起' : '历史作业'}`,
    )
    const controls = node('div', undefined, 'row')
    if (row.waiting) {
      const progress = node('progress')
      progress.dataset.start = row.created
      progress.max = row.duration
      progress.setAttribute('aria-label', '按耗时估算进度')
      controls.append(
        progress,
        node('small', `按时间估算 · 共 ${row.duration / 1000} 秒`),
        button('立即查询', () => monitor.verify(row)),
        button('取消任务', () => monitor.cancel(row)),
      )
    } else if (row.status === 'completed') {
      controls.append(button('读取报告', () => monitor.show(row)))
    }
    const timeline = node('details')
    timeline.open = row.card.querySelector('details')?.open ?? true
    timeline.append(node('summary', '会话事件'), node('pre', row.events.join('\n')))
    row.card.replaceChildren(title, node('code', row.id), stats, controls)
    if (row.events.length) row.card.append(timeline)
    if (row.reply) row.card.append(node('p', row.reply, 'inset'))
    if (row.report) row.card.append(node('pre', row.report, 'report'))
    if (row.status === 'failed')
      row.card.append(node('p', '报告执行失败。关闭模拟失败后可重新提交。'))
  }
  if (container.firstElementChild !== rows[0]?.card)
    for (const row of [...rows].reverse()) container.prepend(row.card)
  tick()
}
function tick() {
  if (session())
    el('expiry').textContent =
      `访问令牌剩余 ${Math.max(0, Math.ceil((session().expiry - Date.now()) / 1000))} 秒 · 按需自动刷新`
  for (const bar of document.querySelectorAll('progress')) {
    bar.value = Math.max(0, Date.now() - Number(bar.dataset.start))
    bar.title = '按时间估计，实际结果以服务端为准'
  }
}
async function generate(
  args = {
    ...selected(),
    idempotencyKey: random(),
    durationSeconds: Number(el('duration').value),
    simulateFailure: el('fail').checked,
  },
  mode = el('mode').value,
) {
  el('generate').disabled = true
  try {
    const result = await call('generate_report', args, mode !== 'tool')
    monitor.start(result, args, mode)
  } catch (e) {
    if (e.status !== 403) throw e
    retry = { args, mode, user }
    el('stepup').hidden = false
  } finally {
    el('generate').disabled = false
  }
}
async function start() {
  tab('auth')
  explain()
  el('policy').value = policy()
  if (location.pathname !== '/callback') return
  const pending = await callback()
  const state = await snapshot()
  user = state.user
  el('who').textContent =
    (user === 'alice' ? '张三' : '李四') + (canReport() ? ' · 报告权限' : ' · 只读')
  el('scope').textContent = session().scope
  el('signed').hidden = false
  el('initial').hidden = true
  el('upgrade').hidden = canReport()
  el('policy').disabled = canReport()
  await discover()
  const shops = JSON.parse((await call('list_shops')).content[0].text)
  for (const shop of shops) el('shop').add(new Option(`${shop.name} · ${shop.id}`, shop.id))
  el('shop').hidden = false
  el('shop').onchange = () => {
    el('business').textContent = ''
    el('stepup').hidden = true
    retry = undefined
  }
  for (const btn of document.querySelectorAll('[data-tab]')) btn.disabled = false
  monitor = createMonitor(user, render, notice)
  monitor.restore(state.jobs, canReport())
  if (pending?.tab === 'jobs' || state.jobs.some((j) => j.status === 'working')) tab('jobs')
  else tab('discover')
  if (pending?.args) {
    if (pending.user !== user || !shops.some((s) => s.id === pending.args.shopId))
      return notice('商家已切换，原请求未执行。')
    el('shop').value = pending.args.shopId
    el('duration').value = pending.args.durationSeconds
    el('mode').value = pending.mode
    el('fail').checked = pending.args.simulateFailure
    explain()
    log('OAuth · 已增量授权，重试原请求', { scope: session().scope, tool: 'generate_report' })
    await generate(pending.args, pending.mode)
  }
}
for (const b of document.querySelectorAll('[data-tab],[data-go]'))
  click(b, () => tab(b.dataset.tab || b.dataset.go))
click(el('clear'), () => el('log').replaceChildren())
click(el('probe'), probe)
click(el('login'), () => login('shops:read'))
click(el('full'), () => login(full, { tab: 'jobs' }))
click(el('upgrade'), () => login(full))
click(el('refresh'), async () => {
  await refresh()
  tick()
  notice('令牌已轮换。')
})
click(el('logout'), logout)
click(el('next'), () => tab('discover'))
click(el('legacy'), () => rpc('initialize'))
click(el('modern'), () => rpc('server/discover'))
click(el('tools'), discover)
el('policy').onchange = async () => {
  sessionStorage.setItem('policy', el('policy').value)
  try {
    await discover()
  } catch (e) {
    notice(e.message)
  }
}
for (const b of document.querySelectorAll('[data-call]'))
  click(b, async () => {
    const name = b.dataset.call
    const result = await call(name, name === 'list_shops' ? {} : selected())
    el('business').textContent = json(JSON.parse(result.content[0].text))
  })
for (const b of document.querySelectorAll('[data-rpc]'))
  click(b, async () => display(b.textContent, json(await rpc(b.dataset.rpc)), false))
click(el('metrics'), async () => display('指标口径', await read('docs://commerce/metrics')))
click(el('prompt'), async () => {
  const p = await rpc('prompts/get', { name: 'shop_diagnosis', arguments: selected() })
  display('shop_diagnosis', p.messages[0].content.text)
})
click(el('local'), () => el('file').click())
el('file').onchange = async () => {
  const file = el('file').files[0]
  if (!file) return
  if (file.size > 256 * 1024 || file.name !== 'SKILL.md')
    return notice('请选择 256 KB 以内的 SKILL.md')
  display('本地 SKILL.md', await file.text())
  log('浏览器 · 读取本地文件', { bytes: file.size, uploaded: false })
}
click(el('skills'), async () =>
  display('远程 Skill 目录', json((await rpc('skills/list')).skills), false),
)
click(el('skill'), async () => {
  const { skills } = await rpc('skills/list')
  const { uri } = skills.find((s) => s.frontmatter.name === 'shop-guide')
  const { skill } = await rpc('skills/get', { uri })
  const text = await read(uri)
  const bytes = new TextEncoder().encode(text)
  const hash = await crypto.subtle.digest('SHA-256', bytes)
  const digest = `sha256:${Array.from(new Uint8Array(hash), (n) => n.toString(16).padStart(2, '0')).join('')}`
  if (!skill.resources.some((r) => r.uri === uri && r.size === bytes.length && r.digest === digest))
    throw Error('正文和清单不匹配')
  display('shop-guide · SHA-256 已核对', text)
})
click(el('private'), async () => {
  try {
    await read('skill://diagnose/SKILL.md')
  } catch (e) {
    if (e.status || !e.protocolError) throw e
    display(
      '服务端内部流程',
      `未开放该文件。生成报告时，服务端执行诊断规则，客户端只获取结果。\n${e.message}`,
      false,
    )
    return
  }
  throw Error('意外读取到内部文件')
})
click(el('include'), () => {
  added.set(preview.source, preview.text)
  context()
  tab('discover')
  el('context').parentElement.open = true
  el('context').scrollTop = el('context').scrollHeight
  el('context').scrollIntoView({ block: 'center' })
})
el('mode').onchange = explain
click(el('generate'), () => generate())
click(el('retry'), () => login(full, { ...retry, tab: 'jobs' }))
click(el('offline'), () => monitor.toggle())
setInterval(tick, 1000)
start().catch((e) => notice(e.message))
