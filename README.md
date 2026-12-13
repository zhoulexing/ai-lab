# AI Lab

用可运行的实验研究 AI 应用如何工作。每个实验可以独立启动，跨实验复用的代码放在工作区包中。首个实验用一个模拟电商系统展示 MCP 的授权、工具调用和异步报告。

## 快速开始

需要 Node.js 24 和 pnpm 9.9.0。实验只使用本地模拟数据，无需模型密钥、数据库服务或真实商家账号。

```sh
git clone https://github.com/zhoulexing/ai-lab.git
cd ai-lab
pnpm install --frozen-lockfile
pnpm mcp
```

打开 [http://127.0.0.1:4310](http://127.0.0.1:4310)，选择模拟商家并授权。先查订单，再生成报告。关闭“使用 Tasks 扩展”后再生成一次，比较两次调用记录中第一个响应和查询方法的区别。

| 实验 | 演示内容 | 入口 |
| --- | --- | --- |
| 01 · 电商 MCP | 授权码与 PKCE、工具和资源、公开 Skill、异步任务与普通工具兼容 | [实验手册](docs/mcp/README.md) · [应用源码](apps/mcp/) |

## 工程结构

```text
apps/mcp/                本地 MCP 服务、浏览器客户端和集成测试
packages/mock-commerce/  两位商家、三家店铺与固定订单的 REST 接口
packages/demo-oauth/     仅限本机实验的授权服务
scripts/                 工作区依赖检查
docs/                    架构说明和分实验操作手册
```

使用 pnpm workspaces 管理依赖，Turborepo 按依赖顺序构建。应用装配各包，公共包不依赖应用。工作区预留 `plugins/*` 给后续可插拔实现。[架构与扩展方式](docs/README.md) · [开发约定](AGENTS.md)

| 命令 | 用途 |
| --- | --- |
| `pnpm mcp` | 只启动 MCP 实验 |
| `pnpm check` | 格式、静态检查、依赖边界、类型检查和自动化测试 |
| `pnpm build` | 构建所有工作区包 |
| `pnpm --filter @ai-lab/mcp start` | 构建后启动 MCP 应用 |

**仅供本机实验。** 这里的商家身份由下拉框模拟。服务只监听 IPv4 回环地址，禁止将演示授权服务用于真实业务或暴露到公网。GitHub 仓库公开，任何提交的源码和 Skill 都对外可读。
