# 实验 01 · 在网页上观察电商 MCP

[回到 AI Lab](../../README.md) · [实验台](http://127.0.0.1:4310)

在项目根目录执行 `pnpm mcp`。打开上面的实验台，网页直接使用同源的 `/mcp` 和 OAuth 接口。无需安装 Agent、配置客户端或提供模型密钥。换端口时可以执行 `PORT=4311 pnpm mcp` 并打开对应地址。一个 SQLite 文件只运行一个实验实例，避免两个进程竞争作业和通知。

## 先看一次推送

1. 点击「授权并体验报告」，选择张三，核对申请的两种权限，点击同意。
2. 在「长任务」选择 SSE 和 15 秒，点击「生成报告」。右侧展开 `tools/call`，查看 `taskId`。订阅首条消息为确认，随后收到当前任务快照。
3. 切到「能力与工具」查看订单，再回到「长任务」。完成时会看到通知、模拟宿主恢复会话、读取正文和返回结果。正常短任务无需调用 `tasks/get`。
4. 再提交两份报告，展开最新的 `subscriptions/listen`，观察两个 ID 共用一个流。点击「断开推送」，等任务完成后「重连并补查」。断开不会取消后台作业。
5. 换成 10 分钟观察续期。也可显式取消或勾选「模拟失败」。进度条按时间估算，实际终态由服务端决定。任务采用固定数据和延迟执行，模拟 Agent 通过规则处理结果，整个流程没有大模型调用。

| 选择             | 首次响应                                   | 谁在等待                                              | 如何取报告                                           |
| ---------------- | ------------------------------------------ | ----------------------------------------------------- | ---------------------------------------------------- |
| Tasks · SSE      | `resultType: task`                         | 网页通过 POST 建立 SSE 流，收到 `notifications/tasks` | 终态携带结果和 URI，网页用 `resources/read` 读取正文 |
| Tasks · 轮询     | `resultType: task`                         | 网页按 `pollIntervalMs` 请求 `tasks/get`              | 从结果中取 URI 并读取                                |
| Tools · 普通作业 | `resultType: complete`，业务状态为 working | 网页定时调用 `get_report_job`                         | 调用 `get_report_result`                             |

3 秒和 15 秒作业建议每 500 毫秒补查，10 分钟作业建议每 10 秒查询。页面不设固定轮询次数。等待中也可以手动查询。关闭页面期间服务仍然执行，但没有浏览器进程去实时响应事件。重新打开并以同一商家授予报告权限后，页面会恢复未完成的作业，并可查看历史报告。

## 逐步理解授权与能力发现

- **探测和拒绝**。未登录时点「探测服务」，查看 401、受保护资源元数据和授权服务器元数据。拒绝登录不会发起授权业务调用。
- **先只读**。选择张三和只读授权，在「能力与工具」对照旧版 `initialize` 探测、现代 `server/discover` 和 `tools/list`。查看名称、说明、输入 Schema。张三的 10001 店铺有 3 笔支付，合计 157 元，1 笔退款。李四只有 20001 店铺。
- **切换目录策略**。隐藏、隐藏并提示、全部展示三种模式分别展示 6、6、8 个工具。页面使用实验专用 HTTP 头 `X-Lab-Discovery` 切换目录策略，不授予额外权限。展开模拟上下文，观察服务指令与工具定义。
- **增量授权**。只读状态下去「长任务」尝试提交。检查 HTTP 403 和 `insufficient_scope`，点「授权并重试」，仍选同一商家。新请求保留 `shops:read` 并增加 `reports:generate`，成功后用原幂等键重试。若选择不同商家则放弃重试。也可在授权页主动升级。报告权限可创建、取消、使用 Tasks 和订阅。未授权的真实工具调用始终在服务端拦截。
- **凭证**。本机模拟 OAuth 使用授权码和 PKCE S256。一次性授权码有效 60 秒，访问令牌 5 分钟，刷新令牌 24 小时，刷新后轮换。页面令牌只在内存，重载后重新授权。点击「刷新令牌」验证轮换，点击「撤销授权」撤销当前授权批次。重新授权会产生独立授权批次。服务端令牌也只存在进程内存。请勿将本机实验暴露到公网。

## 资源、提示词和 Skills

在「资源与 Skills」依次试用目录、模板、指标文档、店铺诊断提示词。点击「加入模拟上下文」查看变化。页面不会执行文档中的代码。

| 来源       | 实际读取流程                                                                                                                                          |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| 本地       | 选择本地 SKILL.md，通过浏览器 File API 读取，不上传                                                                                                   |
| 远程公开   | `skills/list` → `skills/get` → `resources/read`，核对清单里的字节数和 SHA-256 后预览 [shop-guide](../../apps/mcp/skills/public/shop-guide/SKILL.md)   |
| 服务端内部 | 生成报告时使用[诊断示例](../../apps/mcp/skills/internal/diagnose/SKILL.md)里的 JSON 规则。它没有注册进 MCP 目录。点击「尝试读取内部流程」验证拒绝访问 |

公开仓库中的示例源码和文件可读。需要单独保存的规则放在仓库之外，启动时用 `LAB_PRIVATE_SKILL=/绝对路径/SKILL.md pnpm mcp` 指定。执行器仅解析示例格式中的 JSON 阈值，范围为 0 至 1，不解释任意自然语言指令。

## 实现与故障恢复

- [浏览器协议层](../../apps/mcp/transport.js) 处理 PKCE、令牌续期与 SSE 分帧。[页面](../../apps/mcp/client.js) 显示最近 100 条事件，不展示令牌。跳转授权会重建页面记录。
- [模拟宿主](../../apps/mcp/monitor.js) 在 sessionStorage 中按商家保存等待中的任务 ID、模式和会话标识。重连先查状态再订阅，重复终态只处理一次。连接异常时自动重试，多次失败后降级为轮询。访问令牌即将到期时，客户端主动续期并重建订阅。
- [网关](../../apps/mcp/src/app.ts) 验证 Host、Origin、令牌和权限。授权元数据和同源演示页面公开，整个 MCP 端点均需授权。实验专用 `GET /lab/session` 返回当前模拟身份和该商家的作业摘要，用于页面恢复。
- [任务](../../apps/mcp/src/tasks.ts) 使用相同 UUID 作为 taskId 或 jobId。[订阅适配](../../apps/mcp/src/subscriptions.ts) 处理 `params.notifications.taskIds`，校验归属并先确认、再推送快照。每条通知带订阅 ID，发送前复查令牌。心跳约 10 秒，最多 64 条流，每条流最多 64 个任务。此实验不演示需要中途输入的任务。
- [作业](../../apps/mcp/src/jobs.ts) 在 `apps/mcp/.local/reports.sqlite` 保存幂等键、指标快照、模拟时长、状态和报告。重启保留作业与结果，需重新授权。撤销不删除已完成的报告。模拟店铺和订单在 [mock-commerce](../../packages/mock-commerce/src/index.ts)，授权服务在 [demo-oauth](../../packages/demo-oauth/src/index.ts)。

在根目录运行 `pnpm check` 和 `pnpm build`。自动化测试使用独立授权状态与临时数据库。协议参考 [OAuth](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization)、[Tasks](https://modelcontextprotocol.io/extensions/tasks/overview)、[Subscriptions](https://modelcontextprotocol.io/specification/2026-07-28/basic/patterns/subscriptions) 和 [Skills](https://modelcontextprotocol.io/extensions/skills/overview)。
