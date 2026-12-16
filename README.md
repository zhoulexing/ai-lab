# AI Lab

仓库包含面向生产使用的通用 Agent Harness 和独立的 MCP 实验。Harness 提供共享运行时、交互式 CLI 和 TypeScript SDK。MCP 实验独立提供本地授权与异步任务环境。

## 快速开始

需要 Node.js 24 和 pnpm 9.9.0。MCP 实验无需密钥。Agent Harness 通过 pi-ai 调用真实模型，运行前需要配置凭证。

```sh
git clone https://github.com/zhoulexing/ai-lab.git
cd ai-lab
pnpm install --frozen-lockfile
```

在 [`~/.ai-lab/config.json`](docs/agent-cli/README.md) 中设置默认模型、服务商和密钥后，运行 `pnpm agent` 开始交互式对话。默认启用 `Read`，模型可以读取工作目录内的文本文件。用 `pnpm agent --disabled-tools Read` 禁用读取。提问和相关数据会发送给所选服务商，可能产生费用。根目录的 `pnpm dev` 不会启动 Agent。

体验 MCP 时执行 `pnpm mcp`，打开 [本机实验台](http://127.0.0.1:4310)。网页直接充当 MCP 客户端。选「授权并体验报告」，同意模拟商家授权后点击「生成报告」。对比 SSE 推送、Tasks 轮询和普通工具查询。也可以先选「只读授权」，观察权限不足时如何补充授权。无需配置 Codex。

| 模块          | 能力                                             | 入口                                                                                  |
| ------------- | ------------------------------------------------ | ------------------------------------------------------------------------------------- |
| Agent Harness | pi-ai、工具循环、多轮会话与流式事件              | [CLI 使用手册](docs/agent-cli/README.md) · [TypeScript SDK](sdk/typescript/README.md) |
| 电商 MCP 实验 | 增量授权、工具、资源、Skills、任务订阅与断线恢复 | [实验手册](docs/mcp/README.md) · [应用源码](apps/mcp/)                                |

## 工程结构

```text
packages/agent-core/     基于 pi-ai 的执行循环、会话与工具
packages/agent-cli/      React + Ink 交互终端、单次命令和流式协议
sdk/typescript/          启动 CLI 的 TypeScript 客户端
apps/mcp/                本地 MCP 服务、浏览器客户端和集成测试
packages/mock-commerce/  两位商家、三家店铺与固定订单的 REST 接口
packages/demo-oauth/     仅限本机实验的授权服务
scripts/                 工作区依赖检查
docs/                    架构说明和操作手册
```

使用 pnpm workspaces 管理依赖，Turborepo 按依赖顺序构建。应用装配各包，公共包不依赖应用。工作区预留 `plugins/*` 给后续可插拔实现。[架构与扩展方式](docs/README.md) · [开发约定](AGENTS.md)

| 命令                              | 用途                                           |
| --------------------------------- | ---------------------------------------------- |
| `pnpm agent`                      | 进入交互式 Agent 终端                          |
| `pnpm mcp`                        | 只启动 MCP 实验                                |
| `pnpm check`                      | 格式、静态检查、依赖边界、类型检查和自动化测试 |
| `pnpm build`                      | 构建所有工作区包                               |
| `pnpm --filter @ai-lab/mcp start` | 构建后启动 MCP 应用                            |

**MCP 仅供本机实验。** MCP 网页的商家身份由下拉框模拟。服务只监听 IPv4 回环地址，禁止将演示授权服务用于真实业务或暴露到公网。GitHub 仓库公开，任何提交的源码和 Skill 都对外可读。
