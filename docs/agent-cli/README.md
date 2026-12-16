# Agent CLI

[AI Lab](../../README.md) · [TypeScript SDK](../../sdk/typescript/README.md) · [运行架构](../agent-sdk-design.md)

## 启动与配置

在仓库根目录执行 `pnpm install --frozen-lockfile`，然后运行 `pnpm agent`。这是源码入口。执行 `pnpm build` 后还可用 `pnpm exec agent` 运行构建好的 [agent 命令](../../packages/agent-cli/bin/agent.mjs)。

CLI 和 TypeScript SDK 共用 **`~/.ai-lab/config.json`**。这是一个标准 JSON 对象，所有设置直接写入同一文件。已设置 `AI_LAB_HOME` 时，使用该绝对目录下的 `config.json`。在 macOS 或 Linux 上将文件权限设为 600，不要放入仓库。

下面用 OpenAI 举例。请在自己的配置文件中把占位符替换成实际密钥。模型服务商会收到问题、会话上下文、工具定义和查询结果，可能产生费用。

```json
{
  "defaultModel": "openai/gpt-5.4-mini",
  "maxRetries": 2,
  "providers": {
    "openai": {
      "apiKey": "<你的 API Key>",
      "baseUrl": "https://api.openai.com/v1",
      "api": "openai-responses",
      "models": ["gpt-5.4-mini", "gpt-5.4", "gpt-5.5"]
    }
  }
}
```

- `defaultModel` 必填，格式为 `服务商/模型 ID`。名称与 `providers` 下的键对应。模型 ID 自身可以包含斜杠。修改文件后重新启动 CLI 或新建 SDK 客户端即可生效。
- `models` 是该服务商允许选择的模型 ID 列表。对 pi-ai 内置服务商可省略该列表，沿用其模型目录。自定义模型必须加入列表。
- 对内置模型可以省略 `baseUrl` 和 `api`，沿用 pi-ai 的服务地址与协议。只有两项都省略且未填写 `apiKey` 时才允许 pi-ai 使用服务商的环境凭证。显式配置服务地址或协议时，必须在同一服务商对象内填写 `apiKey`。
- 自定义服务商请同时设置 `baseUrl`、`api`、`apiKey` 和 `models`。支持 `openai-responses`、`openai-completions`、`anthropic-messages`。使用 HTTPS 或本机回环 HTTP 地址。模型能否访问由服务商和账号权限决定。
- `--model` 接受默认服务商的模型 ID 或完整的 `服务商/模型 ID`。也可以使用 `--provider <名称> --model <ID>`。命令参数和 SDK 选项仅在本次运行生效。

```sh
pnpm agent
pnpm agent --disabled-tools Read
pnpm -s agent -p "用一句话解释 Agent Loop"
pnpm -s agent exec --json "什么是流式输出？"
pnpm -s agent -p --output-format stream-json "读取 README.md，概括项目用途"
pnpm -s agent --help
```

不带参数时在终端持续对话。传入多个带引号的问题时依次在同一会话执行。也可通过管道把一段文本交给 `-p`。脚本调用请用 `pnpm -s` 或直接运行构建后的命令，避免包管理器日志混入标准输出。

## 模型错误与重试

全局配置的可选字段 `maxRetries` 表示每个模型步骤失败后最多重试几次。取值为 0 到 10 的整数，默认 2，即含首次请求最多尝试 3 次。CLI 参数或 SDK 选项优先于全局配置。

```sh
agent --max-retries 0 -p "读取 README.md，概括项目用途"
agent --max-retries 3
```

- 连接超时、临时限流和部分服务端错误会自动重试。默认两次等待约 0.8–1 秒和 1.6–2 秒，之后按指数增加，最长 8 秒。优先遵循服务商的 `retry-after-ms` 或 `Retry-After`。要求等待超过 60 秒或明确禁止重试时直接返回错误。
- 凭证无效、权限不足、参数不合法和明确的额度耗尽会直接报错。当前请求已经输出正文时，流中断也会直接报错，避免重复输出。重试只重发失败的模型请求，不重复执行先前的工具，不占用额外步骤。服务商可能对多次尝试分别计费。
- 交互界面显示脱敏后的错误、等待时间与重试进度。等待时可以按 Esc 或 Ctrl+C 取消。使用 `-p` 时，文本和 JSON 模式将重试提示写入标准错误，`stream-json` 发送 [`retry` 消息](../../sdk/typescript/README.md#模型错误与重试)。

下面是重试耗尽时的示例。HTTP 状态码和请求 ID 仅在服务商提供时显示。

```text
模型请求失败 (openai/gpt-5.4-mini) · HTTP 503 · Service unavailable · 请求 ID req_example · 已重试 2 次
```

## 终端操作

已将构建入口链接到 PATH 时，直接运行 `agent`。修改源码后执行 `pnpm build` 更新全局命令。交互界面使用 React + Ink，在独立终端屏幕内显示流式回答、Markdown 表格、代码和工具执行状态。退出时回到原来的终端画面。需要把回答留在终端或重定向到文件时，使用 `agent -p "问题"`。

| 操作                                  | 效果                                               |
| ------------------------------------- | -------------------------------------------------- |
| `/`、↑↓、Tab、Enter                   | 筛选、选择、补全、执行命令                         |
| Enter、Ctrl+J                         | 发送、换行。支持多行粘贴                           |
| ↑↓、←→、Ctrl+A / E                    | 浏览本次输入历史、移动光标、跳至开头或结尾         |
| PgUp / PgDn                           | 翻阅长对话，Esc 回到底部                           |
| Esc 或 Ctrl+C                         | 生成时中断当前轮，菜单中返回，编辑时清空草稿       |
| `/new`、`/clear`                      | 分别新建会话、清屏后新建会话，保留旧会话文件       |
| `/model`、`/model <id>`               | 打开模型选择器或直接切换并新建会话，不更改配置文件 |
| `/session`、`/resume`、`/resume <id>` | 查看会话 ID、选择当前工作目录的会话、按 ID 恢复    |
| `/tools`、`/debug` 或 Ctrl+O          | 查看工具列表、展开或折叠工具参数和结果             |
| `/usage`                              | 查看本次终端连接的累计用量，包括切换会话前的请求   |
| `/help`、`/exit` 或 Ctrl+D            | 查看命令和快捷键、退出                             |

状态栏的上下文用量取最近一次模型请求返回的 Token 总数。有已知上下文窗口时显示占比，窗口未知时显示 Token 数。费用根据 pi-ai 的模型目录估算，无法估算时省略，以服务商账单为准。恢复会话会显示历史消息，历史用量不计入本次连接。

## 工具

直接运行 `agent` 即可加载内置工具，目前只有 `Read`。输入 `/tools` 查看当前会话实际启用的工具。

| 命令                                               | 启用的工具 |
| -------------------------------------------------- | ---------- |
| `agent`                                            | `Read`     |
| `agent --disabled-tools Read`                      | 无         |
| `agent --allowed-tools Read`                       | `Read`     |
| `agent --allowed-tools Read --disabled-tools Read` | 无         |

`--allowed-tools` 指定完整的允许列表，覆盖默认工具。`--disabled-tools` 最后移除指定工具，支持逗号分隔或重复传参。工具名称区分大小写，拼错名称会在启动时提示。通过流式协议启动时，命令行和首条消息中的禁用列表取并集。

单次读取示例

```sh
agent --no-session-persistence -p "用 Read 读取 README.md，概括项目用途"
```

`Read` 接受一个相对路径参数，例如 `{"path":"README.md"}`。每次读取一个不超过 64 KiB 的 UTF-8 普通文件，返回路径和完整内容。拒绝绝对路径、工作目录外的文件、以点开头的文件和目录，以及解析后越界的符号链接。

**默认情况下模型可自行选择文件，读取的内容会发送给模型服务商。** 请在可信且不含敏感资料的工作目录使用。默认会话也会保存工具结果，添加 `--no-session-persistence` 可关闭本次保存。

## 会话文件

默认仅在一轮成功结束后，把对话消息和工具结果以明文 JSON 写入 `~/.ai-lab/sessions/`，文件权限为 600。设置 `AI_LAB_HOME` 可更换根目录。用 `--no-session-persistence` 只在当前进程中新建或继续对话，不写入新记录。不要在问题里输入密钥。

使用 `pnpm agent --resume <id>` 恢复会话，需回到原工作目录。恢复的是历史消息，模型、系统提示和工具取自本次启动配置。禁用工具只阻止新的调用，历史消息中已保存的工具结果仍会随会话恢复。两个进程同时恢复时，后写入的一方若仍使用旧版本会得到冲突提示。写入时意外退出可能留下同名 `.lock` 文件，先核对文件中的进程 ID 和会话状态。

## 验证边界

`pnpm check` 检查类型、依赖和测试，`pnpm build` 按依赖顺序构建。测试使用隔离的会话目录、脚本模型和本机 HTTP 流。运行时没有模拟模型回退路径。在可信工作目录中运行上面的单次读取命令，或通过 [TypeScript SDK](../../sdk/typescript/README.md#多轮会话) 验证真实模型调用。
