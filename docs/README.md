# 工程结构与依赖

[AI Lab 入口](../README.md) · [实验 01：电商 MCP](mcp/README.md) · [Agent CLI](agent-cli/README.md) · [SDK 设计](agent-sdk-design.md)

```mermaid
flowchart TB
    ClientSDK[sdk/typescript] -->|子进程与 JSON Lines| CLI[packages/agent-cli]
    Terminal[终端] --> CLI
    CLI --> Core[packages/agent-core]
    Core --> PI[pi-ai 调用真实模型]
    Browser[网页客户端与模拟 Agent] -->|MCP 和 OAuth| App[apps/mcp]
    App -->|SSE 任务推送| Browser
    Client[官方 SDK 测试客户端] --> App
    App --> Auth[packages/demo-oauth]
    App --> Commerce[packages/mock-commerce]
    App --> Jobs[应用内报告任务与 SQLite]
    Jobs --> Rules[服务端诊断规则]
```

## 依赖边界

Agent Harness 以生产使用为目标。`agent-core` 负责通用运行时与内置工具，`agent-cli` 负责配置、运行时装配和终端交互，SDK 通过 CLI 的标准输入输出协议调用。依赖检查会拒绝这三个包直接或间接引入 MCP 实验的模拟店铺和授权服务。

- `apps/*` 管理启动、配置、资源释放、业务编排和面向用户的入口。每个应用有自己的开发命令和测试。应用之间可以通过网络协议交互。
- `packages/*` 管理独立能力，只依赖其他公共包或第三方库。例如模拟电商 API 不依赖 MCP SDK，也可以被其他协议实验调用。
- `sdk/typescript` 是 Node.js 客户端。工作区内部只依赖 `@ai-lab/agent-cli` 的入口和协议。应用可依赖 SDK，CLI 和 Core 不反向依赖 SDK。
- `plugins/*` 预留给需要宿主装配的可替换实现。插件可以依赖公共包，不依赖应用或其他插件。
- [依赖检查](../scripts/check-deps.ts)校验工作区声明的包名、依赖方向和环。所有内部依赖通过 `workspace:*` 声明，经包的公开入口导入。没有复用需求的实现留在所属实验内部。

## 添加实验

1. 在 `apps/<name>` 新建 `@ai-lab/<name>`。沿用现有 `dev`、`typecheck` 和 `build` 脚本及两份 tsconfig 的约定。应用独立选择端口，运行数据放在自己的 `.local/`。
2. 公共包沿用 `@ai-lab/source` 条件导出，以便未构建时运行测试。构建时解析依赖包的 `dist`。共享第三方依赖版本通过根目录的 pnpm catalog 管理。
3. 在工作区的 `test/*.test.ts` 添加成功和失败用例。更新锁文件、根 README 的实验列表和 `docs/<name>/README.md`，写明运行方式和验证边界。
