# Nivik

**AI 原生图表工具——描述你的想法，得到一张清晰的图。**

通过流式、契约优先的 Agent 工作流，将意图转化为可编辑图表。

[English](./README.md) · **简体中文**

![Node.js >= 20.9](https://img.shields.io/badge/Node.js-%3E%3D20.9-339933?logo=nodedotjs&logoColor=white) ![pnpm 10.34.5](https://img.shields.io/badge/pnpm-10.34.5-F69220?logo=pnpm&logoColor=white)

 ![Next.js 16.3.4](https://img.shields.io/badge/Next.js-16.3.4-000000?logo=nextdotjs&logoColor=white)![TypeScript 5.9.3](https://img.shields.io/badge/TypeScript-5.9.3-3178C6?logo=typescript&logoColor=white) ![React 19.2.8](https://img.shields.io/badge/React-19.2.8-61DAFB?logo=react&logoColor=111827) ![代码风格：Biome](https://img.shields.io/badge/code%20style-Biome-60A5FA?logo=biome&logoColor=white)

## 项目概览

Nivik 是一个 AI 原生图表工作台，建立在一个简单的理念之上：描述你想表达的内容，然后在可编辑图表中继续完善结果。

Nivik 没有把 AI 调用直接耦合在 UI 组件里，而是将 Web 产品层、Node.js Agent Runtime 与同构 Agent Core 分开。共享的 Zod 协议会验证跨越每一层边界的请求和流式事件。

> [!IMPORTANT]
> 画布使用已配置的模型生成和编辑图表。可在设置的 AI 页面保存模型、接口地址和 API Key。



## 核心亮点

- **AI 优先的画布工作流**——输入你的需求，通过明确的执行阶段观察图表逐步生成。
- **默认流式传输**——Runtime 通过 NDJSON 返回经过验证的 `RunEvent`，无需等待一个庞大的最终响应。
- **Runtime 隔离**——Next.js 负责产品层；独立的 Hono 服务负责长时间 Agent 执行、取消操作以及后续的模型代理。
- **契约优先通信**——`RunRequest`、`RunEvent`、Runtime 响应和错误码只有一个 Zod 真相来源。
- **Harness Engineering**——阶段预算、超时、取消、可恢复重试、用量统计和敏感信息脱敏都位于 Agent Core。
- **浏览器内生成**——画布可在 Web Worker 中运行 Agent，调用用户在设置里保存的模型和密钥。
- **完整的产品外壳**——图表库、模板、集成、设置和画布路由共用一套可复用组件系统。



## 架构

```mermaid
flowchart LR
    U["用户"] --> W["apps/web<br/>Next.js 产品层"]
    W -- "RunRequest / HTTP" --> R["apps/agent<br/>Node.js Agent Runtime"]
    R -- "RunEvent / NDJSON" --> W
    R --> A["packages/agent<br/>同构 Agent Core"]
    W -- "浏览器模型 / Web Worker" --> A
    P["packages/protocol<br/>Zod 契约"] --- W
    P --- R
    P --- A
```



依赖方向被有意收窄：

1. `apps/web` 负责导航、本地产品状态、设置以及流式 UI 更新。
2. `apps/agent` 暴露 HTTP Runtime，管理运行生命周期和 CORS，并承载 Agent Core。
3. `packages/agent` 不依赖 Node.js 和 DOM 全局对象，服务端和浏览器 Worker 共用同一套核心。
4. `packages/protocol` 是所有层共同使用的边界契约。



## 仓库结构


| 路径                  | 包名                     | 职责                                                            |
| ------------------- | ---------------------- | ------------------------------------------------------------- |
| `apps/web`          | `@nivik/web`           | Next.js 16 产品 UI：图表库、模板、集成、设置和画布工作台。                          |
| `apps/agent`        | `@nivik/agent-runtime` | 基于 Hono 的 Node.js Runtime，提供健康检查、运行、状态、取消、CORS 和 NDJSON 流式接口。 |
| `packages/protocol` | `@nivik/protocol`      | Zod Schema、错误码、Runtime 契约和 NDJSON 编解码器。                       |
| `packages/agent`    | `@nivik/agent`         | 同构 Agent 接口、Harness 内核、预算、重试、取消、脱敏和模拟 Agent。                  |
| `packages/ui`       | `@nivik/ui`            | 设计令牌、颜色体系和共享产品组件。                                             |
| `.githooks`         | —                      | 版本化 Git 提交策略及本地 Hook 实现。                                      |




## 快速开始



### 环境要求

- Node.js `>= 20.9`（推荐 Node.js 24）
- 通过 Corepack 使用 pnpm 10



### 安装并运行

```bash
git clone https://github.com/IvanCodesDev/Nivik.git
cd Nivik
corepack enable
pnpm install
pnpm dev
```

开发命令会同时启动两个应用：

- Web 产品：[http://localhost:3000](http://localhost:3000)
- Agent Runtime 健康检查：[http://127.0.0.1:3400/healthz](http://127.0.0.1:3400/healthz)

在「设置 → 通用」中可将 draw.io 设为新图表的默认渲染器，也可以直接[打开 draw.io 画布](http://localhost:3000/canvas/new?renderer=drawio)。首次启动或构建 Web 应用时会下载并校验约 54 MB 的官方编辑器，此后从本地加载。离线安装时，可将 `NIVIK_DRAWIO_ARCHIVE` 指向 [v32.7.10 的 draw.war](https://github.com/jgraph/drawio/releases/tag/v32.7.10)。

需要时也可以只启动一端：

```bash
pnpm dev:web
pnpm dev:agent
```



## 常用命令


| 命令                 | 说明                          |
| ------------------ | --------------------------- |
| `pnpm dev`         | 并行启动 Web 产品和 Agent Runtime。 |
| `pnpm dev:web`     | 仅启动 Next.js 应用。             |
| `pnpm dev:agent`   | 仅启动 Node.js Agent Runtime。  |
| `pnpm build`       | 构建所有应用与包。                   |
| `pnpm start`       | 运行两个生产构建。                   |
| `pnpm typecheck`   | 对每个工作区包执行 TypeScript 检查。    |
| `pnpm lint`        | 使用 Biome 检查格式和 Lint 规则。     |
| `pnpm lint:fix`    | 应用安全的 Biome 格式化和 Lint 修复。   |
| `pnpm test`        | 运行 Vitest 测试套件。             |
| `pnpm deps`        | 使用 dependency-cruiser 校验包依赖方向。 |
| `pnpm hooks:check` | 不创建提交，直接检查当前暂存区是否符合仓库策略。    |




## 配置


| 环境变量                          | 使用方     | 默认值                     | 用途                         |
| ----------------------------- | ------- | ----------------------- | -------------------------- |
| `NEXT_PUBLIC_NIVIK_AGENT_URL` | Web     | — | 由部署者在构建时指定的可选 Runtime 地址。 |
| `NIVIK_AGENT_HOST`            | Runtime | `127.0.0.1`             | Runtime 监听地址。              |
| `NIVIK_AGENT_PORT`            | Runtime | `3400`                  | Runtime HTTP 端口。           |
| `NIVIK_WEB_ORIGIN`            | Runtime | `http://localhost:3000` | 以逗号分隔的 CORS 白名单。           |
| `NIVIK_MODEL` / `NIVIK_API_KEY` | Runtime | — | 服务端生成所用的模型 ID 和密钥。 |
| `NIVIK_MODEL_BASE_URL` | Runtime | `https://api.openai.com/v1` | 服务端模型的 OpenAI 兼容接口。 |




## Runtime API


| 方法     | 路由                    | 用途                                |
| ------ | --------------------- | --------------------------------- |
| `GET`  | `/healthz`            | 获取 Runtime 健康状态、版本、协议版本和运行数量。     |
| `POST` | `/v1/runs`            | 启动一次运行，并以 NDJSON 流式返回 `RunEvent`。 |
| `GET`  | `/v1/runs/:id`        | 读取指定运行保留的摘要。                      |
| `POST` | `/v1/runs/:id/cancel` | 取消正在执行的运行。                        |




## 工程原则

- 所有工作区包都启用 **TypeScript 严格模式**。
- **同构核心**：`packages/agent` 和 `packages/protocol` 不直接访问 Node.js 或 DOM 全局对象。
- 通过 `AgentDeps` 进行**宿主能力依赖注入**。
- **验证所有边界**：格式错误的请求和流式事件会在协议边界失败。
- **确定性终止**：Pipeline 先发出用量事件，然后只发出一个终止事件。
- **密钥本地优先**：设置页默认将模型密钥加密保存在当前浏览器的本地数据库。密钥安全设置支持仅在本标签页临时使用，导出文件不含密钥。
- 使用 pnpm workspace 管理小而明确的依赖关系。



## 仓库提交策略

`pnpm install` 会启用 `.githooks` 中版本化的 Git Hook。当前仓库执行单一作者策略：

```bash
git config user.name "IvanCodesDev"
git config user.email "<你的邮箱>"
```

Hook 会拒绝：

- 任何不是 `IvanCodesDev` 的作者或提交者，尤其是 Coding Agent 和机器人身份；
- 提交消息中的 `Co-authored-by` 以及任何由 Agent 生成的署名；
- `docs/` 下的私有文档、依赖和构建产物、环境变量文件、Agent 指令文件、QA 产物及凭据文件；
- 过大的暂存文件，以及内容疑似 API Key 或私钥的文件。

在 Push 之前还会再次检查同一套身份、提交消息和路径策略。具体规则定义在 `[.githooks/policy.json](./.githooks/policy.json)`。

## 开发路线

- 标准图表 IR 与事务式 Change Set
- 本地持久化与恢复
- 真实模型提供商、BYOK 与 Runtime 代理
- 布局引擎与渲染器适配器
- 数据源导入与更完整的审查/修复循环
- 通过浏览器 Worker 完全在本地执行 Agent



## 项目状态

画布使用已配置的模型生成和编辑图表。可在设置的 AI 页面保存模型、接口地址和 API Key。

## 许可证

Nivik 目前尚未发布开源许可证。
