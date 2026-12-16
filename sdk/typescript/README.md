# @ai-lab/agent-sdk

Node.js 24 的 TypeScript 客户端。SDK 自动启动配套的 [Agent CLI](../../docs/agent-cli/README.md)，通过标准输入输出收发 JSON Lines 消息。模型和凭证由 CLI 从 [全局配置](../../docs/agent-cli/README.md) 读取。仓库内使用 `workspace:*` 依赖，尚未发布到 npm。

## 一次提问

```ts
import { query, type HarnessOption } from '@ai-lab/agent-sdk'

const options: HarnessOption = {
  maxTurns: 8,
  maxRetries: 2,
  persistSession: false,
}

for await (const message of query({ prompt: '解释一下 Agent Loop', options })) {
  if (message.type === 'assistant') process.stdout.write(message.content)
  if (message.type === 'result' && message.status !== 'completed') {
    throw new Error(message.error ?? message.status)
  }
}
```

`assistant.content` 是增量文本，可能包含工具调用前的说明。只要最终答案时读取 `result.result`。每轮先收到 `system`，含 `sessionId`、模型和工具列表。工具调用分别产生 `tool_use` 与 `tool_result`。正常结束的消息流以一条 `result` 收尾，包含状态、步数和 Token 用量。参数、进程启动和协议错误会抛出异常。

## 模型错误与重试

模型请求将要重试时，SDK 先返回一条 `retry` 消息。可以用 `message.error` 打印脱敏后的原因，`retry` 是从 1 开始的重试序号，`maxRetries` 是上限，`delayMs` 是等待毫秒数。取消信号也能中断等待。

模型请求最终失败时，`result.status` 为 `failed`，`result.error` 可直接展示。`result.modelError` 提供 `provider`、`model`、`message`、`attempts`（含首次请求），以及可选的 HTTP 状态码 `status` 和请求 ID `requestId`。具体策略见 [CLI 重试说明](../../docs/agent-cli/README.md#模型错误与重试)。

## 多轮会话

```ts
import { AgentClient } from '@ai-lab/agent-sdk'

const client = new AgentClient({
  allowedTools: ['Read'],
  persistSession: false,
})

try {
  for (const prompt of ['读取 README.md，概括项目用途。', '文档列出的启动命令有哪些？']) {
    for await (const message of client.query(prompt)) {
      if (message.type === 'result') console.log(message.status, message.result)
    }
  }
} finally {
  await client.close()
}
```

请在允许模型读取的工作目录中运行。以上调用会将提问和读取的内容发给所选模型服务商。

- `query({ prompt, options })` 自动启动和回收 CLI。用 `options.resume` 传回已保存的会话 ID，可在新进程恢复历史。
- `AgentClient` 首次调用时启动子进程，后续串行复用。可使用 `await using` 或显式 `close()`。直接跳出尚未收到终态的迭代会关闭客户端。
- 要中断并继续使用客户端，可调用 `client.interrupt()` 或传入 `client.query(prompt, signal)`，继续读到 `aborted` 结果。已经取消的信号会在启动前抛出异常。

## HarnessOption

| 字段                | 含义                                                                           |
| ------------------- | ------------------------------------------------------------------------------ |
| `model`、`provider` | 默认使用全局 `defaultModel`，可传 `model: "服务商/模型 ID"` 临时覆盖           |
| `cwd`               | CLI 子进程的工作目录，默认继承调用方                                           |
| `systemPrompt`      | 系统提示词                                                                     |
| `allowedTools`      | 省略时加载内置工具，目前为 `Read`。传入列表时仅启用所列工具，`[]` 禁用所有工具 |
| `disabledTools`     | 禁用指定工具，优先于 `allowedTools`。例如 `["Read"]` 禁止新文件读取            |
| `maxTurns`          | 单次提问允许的模型步骤数，默认 8。重试不增加步数，耗尽时不再启动新工具         |
| `maxRetries`        | 每步最多重试次数，0 到 10 的整数。默认读取全局配置，未配置时为 2，设为 0 关闭  |
| `resume`            | 从当前工作目录对应的会话 ID 恢复历史                                           |
| `persistSession`    | 默认 true。设为 false 禁止写入本轮对话                                         |
| `signal`            | 本地 AbortSignal。取消时 SDK 转发中断消息                                      |

默认允许模型读取 `cwd` 下的文本文件。可用 `{ disabledTools: ["Read"] }` 禁止读取，或用 `{ allowedTools: [] }` 关闭全部工具。读取内容会发送给模型服务商，使用限制见 [Read 说明](../../docs/agent-cli/README.md#工具)。

原先直接创建 Agent 或编写工具的调用方，可使用 [@ai-lab/agent-core](../../packages/agent-core/src/index.ts) 的 `createAgent`、`defineTool`。自定义函数目前仅支持在 Core 所在进程执行。
