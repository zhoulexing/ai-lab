# Agent Harness 运行架构

[工程结构](README.md) · [CLI 使用手册](agent-cli/README.md) · [TypeScript SDK](../sdk/typescript/README.md)

## 三个包的边界

```text
TypeScript 代码 → @ai-lab/agent-sdk ── stdin/stdout ──┐
终端用户 ───────────────────────────────────────────────┤
                                                       ▼
                                               @ai-lab/agent-cli
                                                       │
                                               @ai-lab/agent-core
                                                       │
                                                     pi-ai
```

- [Core](../packages/agent-core/src/index.ts) 接受模型和可执行工具，负责循环、消息、取消和事件。业务可以在同一 Node 进程直接嵌入 Core。
- [CLI](../packages/agent-cli/src/main.ts) 统一装配模型、凭证、工具和存储。终端交互、单次执行和 SDK 都经过同一个 [bootstrap](../packages/agent-cli/src/bootstrap.ts)。
- [TypeScript SDK](../sdk/typescript/README.md) 通过公开的 CLI 入口创建子进程，提供 `query`、`HarnessOption` 和 `AgentClient`。SDK 内部没有第二套执行循环。

## 交互终端

[main.ts](../packages/agent-cli/src/main.ts) 只在交互模式且输入输出均为 TTY 时动态加载 [React + Ink 界面](../packages/agent-cli/src/tui/index.tsx)。单次执行和 SDK 子进程沿用原来的输出路径。

```text
packages/agent-cli/src/tui/
├── index.tsx       启动 Ink，退出时恢复终端
├── App.tsx         装配会话、命令和当前界面
├── screens/        聊天主屏与共用的模型、会话、帮助选择面板
├── components/     欢迎区、消息、Markdown、输入框、动画、状态栏和选择列表
├── commands/       命令目录、模型与会话选项
├── hooks/          运行与中断、命令执行、键盘和输入历史
├── state/          会话历史转换与界面状态更新
└── theme/          颜色和终端文本过滤
```

输入框把问题交给 `useAgent`，由 `runtime.run()` 调用同一个 Core。界面合并连续的文本片段，遇到工具调用或最终结果立即刷新。React 的 `useReducer` 维护消息和用量，聊天屏与选择面板各自处理获得焦点时的按键。模型调用结束时的上下文用量与预估费用仅供终端展示，不改变 JSON Lines 协议。

## 标准输入输出协议

`agent -p --input-format stream-json --output-format stream-json` 每行读写一条 UTF-8 JSON。协议类型和校验放在 [protocol.ts](../packages/agent-cli/src/exec/protocol.ts)，诊断信息走 stderr。

```json
{"type":"user","prompt":"读取 README.md，概括项目用途。","options":{"allowedTools":["Read"],"persistSession":false}}
{"type":"user","prompt":"文档列出的启动命令有哪些？"}
```

一个子进程对应一个会话，首条输入可以指定运行配置，后续按顺序提问。显式 CLI 参数优先。每轮依次输出 `system`、零到多条文本增量、工具消息或 `retry` 消息、`result`。运行失败和取消用结果状态表示。配置或协议异常输出 `error` 后退出。运行中收到 `{"type":"interrupt"}` 时取消当前轮。输入结束后等待已提交的问题处理完成。

CLI 持久化成功的会话快照，Core 只维护内存历史。配置、凭证和执行函数不作为历史消息保存。恢复时读取上次提交的消息，重新装配本次使用的模型与工具。会话文件和命令说明见[CLI 使用手册](agent-cli/README.md)。

## Core 目录结构

首版按以下目录组织。每个目录可以从一个文件起步，等职责需要单独修改或测试时再拆分。类型跟随所属模块，包根的 `index.ts` 只导出调用方需要的接口。

```text
packages/agent-core/src/
├── agent/
│   ├── agent.ts             创建 Agent 和会话入口
│   └── config.ts            配置校验与默认值
├── loop/
│   ├── loop.ts              推进循环，汇总用量，返回运行结果
│   ├── step.ts              协调一个模型步骤及其工具执行
│   └── stop-condition.ts    判断结束、取消、截断和步数限制
├── model/
│   ├── pi-ai.ts             调用模型，转发增量，按策略重试
│   ├── error.ts             提取模型错误详情，过滤敏感字段
│   └── retry.ts             判断是否重试，计算等待时间
├── tools/
│   ├── define.ts            定义工具与参数类型
│   ├── registry.ts          注册、查重与查找
│   ├── validation.ts        校验调用 ID 和参数
│   ├── executor.ts          执行工具并生成 toolResult
│   ├── index.ts             导出工具定义和内置工具
│   └── read/read.ts         读取工作目录下的文本文件
├── session/
│   ├── session.ts           接收输入，控制并发，提交已完成的历史
│   └── message.ts           构造消息，维护本轮消息顺序
├── context/
│   └── builder.ts           组装本次请求的提示词、消息和工具定义
├── event/
│   ├── types.ts             定义运行事件
│   └── stream.ts            将事件传给调用方
└── index.ts                 Core 公开入口
```

一次调用从 `session.run()` 进入 `loop/loop.ts`。每一步由 `loop/step.ts` 协调 `context/`、`model/` 和 `tools/`。会话保存完整历史，`context/` 决定本次请求带哪些内容。这个边界让后续的上下文压缩可以保留原始会话记录。

通用工具放在 Core 的 `tools/<名称>/` 下。[Read](../packages/agent-core/src/tools/read/read.ts) 通过 `createReadTool(cwd)` 创建，参数、文件检查和读取逻辑都在这里。[CLI 入口](../packages/agent-cli/src/bootstrap.ts) 把工作目录和选项传入 Core 的 [createBuiltinTools](../packages/agent-core/src/tools/index.ts)。Core 默认加载全部内置工具，指定 `allowedTools` 时仅选取列出的工具，再移除 `disabledTools` 中的工具。直接嵌入 `createAgent` 的调用方可通过 `tools` 传入自定义工具。

下列能力尚未实现。独立扩展目录已用 `.gitkeep` 预留，按需求添加实现。

| 能力         | 位置                                         | 职责                                          |
| ------------ | -------------------------------------------- | --------------------------------------------- |
| 长上下文     | `context/budget.ts`、`context/compaction.ts` | 计算 Token 预算，压缩请求上下文               |
| 工具权限     | `permission/`                                | 在工具执行前判断是否允许或需要审批            |
| 生命周期钩子 | `hook/`                                      | 允许宿主在指定阶段干预执行                    |
| Skills       | `skill/`                                     | 发现并按需加载技能                            |
| MCP          | `mcp/`                                       | 把已连接的 MCP 服务提供的工具适配为 Core 工具 |
| 子 Agent     | `subagent/`                                  | 创建独立会话，运行子任务并返回结果            |

## 执行模型

| 概念    | 职责和生命周期                                                                                                  |
| ------- | --------------------------------------------------------------------------------------------------------------- |
| Agent   | 一份可复用的模型、提示词、工具和限制配置。构造时拒绝重名工具。工作目录或工具权限变化时重新装配 Agent            |
| Session | 一个独立的内存消息列表。同一会话运行中再次提交，返回忙碌错误。不同会话互不影响                                  |
| Run     | 一次用户输入到结束。接收 `signal` 和可选 `onEvent`，返回 `status`、`text`、`steps`、累计 `usage` 和可选错误信息 |
| Step    | 一次模型调用及其要求的零到多次工具执行。多条调用分别计工具次数，合计只占一个 Step                               |

`defineTool` 把模型可见的名称、说明、参数 Schema 与本地的 `execute` 放在一起。参数类型从 Schema 推导，运行时仍做校验。工具由宿主绑定工作目录等运行环境，模型只提供调用参数。工具返回 JSON 可序列化数据，由 Core 统一转成文本内容块。

## 循环如何工作

```text
复制已完成的会话历史，追加当前 user 消息
最多执行 maxSteps 次
  检查取消信号
  用当前消息和工具定义调用 pi-ai，转发文本增量，等待完整响应
  汇总每次尝试的 usage，若可重试则等待后重新发送当前请求
  处理取消、最终错误或截断
  追加完整 assistant 消息，保留所有内容块
  若正常结束且没有工具调用，提交本轮历史并返回 completed
  若响应要求工具却没有完整调用，返回 failed
  若已无下一次模型调用额度，返回 step_limit，不再启动工具
  对每个 toolCall 顺序执行
    检查取消信号，查找工具，使用 validateToolArguments 校验并取返回值
    执行工具，将成功或可恢复错误写成一条与 call.id 匹配的 toolResult
  所有结果齐全后进入下一次模型调用
```

- **完整性**。先写一条完整的 assistant 消息，再写这一批结果。每条结果保留 `toolCallId`、`toolName`、`content`、`isError` 和时间戳。工具调用 ID 缺失或在同一批重复时，整批拒绝执行。中间文本可以展示，最终 `text` 只取最后正常结束的回答。
- **重试**。Core 统一控制重试，调用 pi-ai 时关闭其内部重试。每次失败后若要再试，会在 `model_end` 之后发出 `model_retry`，CLI 转发为 `retry`。重试复用当前上下文和步骤编号，最终失败时返回脱敏的 `error` 与结构化的 `modelError`。详见[重试策略](agent-cli/README.md#模型错误与重试)。
- **错误**。未知工具、参数错误、业务查询失败返回可理解的 `isError: true`，允许模型修正。模型报错、协议异常返回 `failed`，输出达到长度限制返回 `truncated`。不把原始异常堆栈和凭证放进消息。
- **取消与历史**。同一 `AbortSignal` 传给模型和工具。取消后不再启动新任务，忽略迟到结果，返回 `aborted`。只有 `completed` 才提交本轮历史，其他状态保留此前的会话。此策略只适用于首版只读工具，丢弃消息无法撤销外部写入。
- **流式输出**。最终统一走 `models.stream()` 和 `await stream.result()`。不执行流中的半截参数，不保留可变的 `partial` 引用。普通调用省略 `onEvent` 即可。事件用于观察运行，不能靠拼接文本恢复会话。

正常事件序列为 `run_start → step_start → text_delta* → model_end → (tool_start → tool_end)* → step_end → … → run_end`。关联字段用 `runId`、`step`、`toolCallId`。每个已开始的 Run 恰好结束一次，CLI 只转发交互和 SDK 所需的事件，最终状态取自 Run 返回值。
