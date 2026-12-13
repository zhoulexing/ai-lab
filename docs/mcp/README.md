# 实验 01 · 通过 MCP 查询模拟店铺并生成报告

目标是把真实的协议通信和可重复的业务数据放在一起，观察宿主从授权到读取报告的过程。[回到工程入口](../../README.md)

## 一次完整实验

在仓库根目录执行 `pnpm mcp`，访问 [本机实验页](http://127.0.0.1:4310)。端口冲突时可执行 `PORT=4311 pnpm mcp`，访问对应的 127.0.0.1 地址。页面右侧展示 MCP 请求和响应，不记录令牌。

1. **拒绝和授权**。第一次选择拒绝，观察没有获得数据。再次登录，选择张三并允许访问。张三能看见水果旗舰店和水果分店，李四只看见数码旗舰店。
2. **发现服务**。点击服务能力、工具、资源、提示词。在 `server/discover` 中查看核心能力和扩展，在 `tools/list` 检查参数 Schema。
3. **查证数据**。选择水果旗舰店 10001，查看订单和指标口径。支付金额 49 + 69 + 39 = 157 元，3 笔订单中有 1 笔退款，退款率是 33.3%。金额在 REST 数据里以分为单位。
4. **读取公开 Skill**。点击公开 Skill，依次观察 `skills/list`、`skills/get` 和 `resources/read`。只有 [公开目录](../../apps/mcp/skills/public/)被加载。
5. **比较长任务**。打开 Tasks，生成报告，查看 `resultType: "task"` 和 `tasks/get`。关闭 Tasks，再生成报告，比较 `resultType: "complete"` 与业务状态 `working`。两种方式最终都通过 `resources/read` 读取正文。
6. **取消**。生成后约三秒内点击取消，再查看终态。若后台先完成，仍可能得到报告。
7. **刷新与撤销**。手动刷新令牌，或五分钟后再次操作，页面会在请求前检查有效期。撤销后切换为李四重新实验。页面刷新会丢失内存中的令牌。

## 服务和模块

```mermaid
sequenceDiagram
    participant B as 本地浏览器
    participant O as 演示 OAuth
    participant M as MCP 接入层
    participant C as 模拟电商 API
    participant J as SQLite 作业
    B->>O: 模拟登录、同意、授权码与 PKCE
    O-->>B: Access Token 与 Refresh Token
    B->>M: server/discover 与 tools/list
    B->>M: tools/call generate_report
    M->>C: 用已验证的主体读取店铺指标
    C-->>M: 指标快照
    M->>J: 持久化幂等键与快照
    M-->>B: taskId 或 jobId
    B->>M: tasks/get 或 get_report_job
    M->>J: 按主体查询
    J-->>M: 任务状态与报告
    M-->>B: 报告 URI
    B->>M: resources/read
    M-->>B: 重新校验归属后返回报告
```

| 能力           | 位置与接口                                                                                                                                           |
| -------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| OAuth 模拟授权 | [demo-oauth](../../packages/demo-oauth/src/index.ts) 提供受保护资源和授权服务器元数据、`/oauth/authorize`、`/oauth/token`、`/oauth/revoke`           |
| 模拟 REST      | [mock-commerce](../../packages/mock-commerce/src/index.ts) 提供 `GET /api/shops` 和 `GET /api/shops/{id}/{orders,products,metrics}`                  |
| MCP 网关与适配 | [app.ts](../../apps/mcp/src/app.ts) 将 `/mcp` 的 Streamable HTTP 请求交给官方 SDK v2，按授权主体调用同进程的 Hono 路由                               |
| 工具           | `list_shops`、`list_orders`、`list_products`、`get_metrics`、`generate_report`、`get_report_job`、`cancel_report_job`、`get_report_result`           |
| 资源与提示词   | `docs://commerce/metrics`、`report://shop/{id}`、`shop_diagnosis`                                                                                    |
| 报告作业       | [jobs.ts](../../apps/mcp/src/jobs.ts) 每 100 毫秒扫描到期任务，用确定性规则生成报告。数据库在 `apps/mcp/.local/reports.sqlite`                       |
| 协议任务       | [tasks.ts](../../apps/mcp/src/tasks.ts) 负责按客户端声明返回句柄、查询和取消。演示中 taskId 与 jobId 使用同一 UUID                                   |
| 客户端         | [浏览器客户端](../../apps/mcp/client.js) 展示原始报文，[集成测试](../../apps/mcp/test/http.test.ts) 还使用官方 TypeScript Client 和内存 fetch 适配器 |

## 约束与验证

- 实验使用一个预注册公共客户端 `ai-lab-local`，仅接受同源 `/callback`。授权码一次有效、60 秒过期，使用 PKCE S256。访问令牌有效 5 分钟，刷新令牌有效 24 小时，每次使用后轮换。令牌保存在进程内存，重启后需重新授权。模拟账号没有真正的身份校验。
- `shops:read` 可以读本人的模拟店铺和报告。`reports:generate` 额外允许提交、取消和使用 Tasks。网关、模拟 API 和 OAuth 同一进程，内部调用只传已验证身份。这里没有提供供真实下游服务使用的令牌交换机制。
- 作业以商家和幂等键去重，同一键更换店铺会失败。服务重启后重新扫描未完成作业。撤销令牌限制后续请求，不会删除已保存的业务数据。报告保留到本地数据库被清理为止。
- 服务端分析使用示例规则，没有调用模型，也没有将内部实现注册为可读取的 MCP 资源。**公开仓库中的源码本身可以被任何人查看**。真实私有 Skill 必须在仓库外独立存放并配置读取权限。
- 当前不包含生产身份系统、动态客户端注册、第三方 Agent 的 OAuth 联调、模型驱动的私有 Skill 执行、需要中途输入的 Tasks、Elicitation 或主动订阅演示。`tasks/update` 对没有待答项的作业仅确认接收。
- 在根目录运行 `pnpm check` 验证协议、授权、跨用户隔离、任务取消与 SQLite 恢复。`pnpm build` 验证工作区构建。测试不需要联网调用模型。

协议参考：[2026-07-28](https://modelcontextprotocol.io/specification/2026-07-28) · [OAuth](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization) · [Tasks](https://modelcontextprotocol.io/extensions/tasks/overview) · [Skills](https://modelcontextprotocol.io/extensions/skills/overview)。
