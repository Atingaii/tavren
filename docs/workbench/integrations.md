# 接入 GitHub 和 CI

Tavren Host 按项目接收事件。Webhook bridge 校验发送方的签名，并将事件转发给 Host。GitHub 事件可以提供提交、PR 和检查状态。受信任的 CI 可以提交关联到任务、需求版本和具体 Git 提交的验收证据。

## 创建项目接入凭据

在已使用 Host 管理凭据认证的 `/ws` 连接中调用 `integrations.create`。示例中的 `projectId` 使用 Tavren 项目 ID。`externalProjectKey` 由你指定，必须与发送方和 bridge 的配置一致。为每个来源分别创建凭据。

```json
{
  "op": "call",
  "requestId": "create-github-source",
  "target": "integrations",
  "action": "create",
  "args": {
    "projectId": "PROJECT_ID",
    "kind": "github",
    "title": "审批项目 GitHub",
    "externalProjectKey": "engineering/approval"
  }
}
```

回复包含 `result.source.id` 和一次性显示的 `result.token`。将 token 保存在 bridge 的环境变量或服务凭据中。`integrations.list` 可查看来源和撤销时间，`integrations.revoke` 使用 `args.id` 撤销凭据。轮换时创建新来源并验证转发，再撤销旧来源。去重范围以来源 ID 为界，轮换期间应避免向两个来源同时投递同一事件。

## 启动 bridge

将以下示例保存为 `bridge.json`，只保留实际使用的路由。每条路由的 `integrationTokenEnv` 指向对应来源的 token，`signingSecretEnv` 指向发送方已配置的签名密钥。`hostOrigin` 使用 HTTPS 或本机 HTTP，路径由程序指定。

```json
{
  "hostOrigin": "http://127.0.0.1:8787",
  "port": 8791,
  "routes": [
    {
      "name": "approval-git",
      "kind": "github",
      "externalProjectKey": "engineering/approval",
      "repository": "engineering/approval",
      "githubRepositoryId": 12345678,
      "signingSecretEnv": "APPROVAL_GITHUB_SIGNING_SECRET",
      "integrationTokenEnv": "APPROVAL_GITHUB_HOST_TOKEN"
    },
    {
      "name": "approval-github-checks",
      "kind": "github-ci",
      "externalProjectKey": "approval-github-checks",
      "repository": "engineering/approval",
      "githubRepositoryId": 12345678,
      "signingSecretEnv": "APPROVAL_GITHUB_CHECKS_SIGNING_SECRET",
      "integrationTokenEnv": "APPROVAL_GITHUB_CHECKS_HOST_TOKEN"
    },
    {
      "name": "approval-proof",
      "kind": "ci",
      "externalProjectKey": "approval-trusted-ci",
      "repositoryId": "REPOSITORY_ID",
      "checkIds": ["integration-tests"],
      "signingSecretEnv": "APPROVAL_PROOF_SIGNING_SECRET",
      "integrationTokenEnv": "APPROVAL_PROOF_HOST_TOKEN"
    }
  ]
}
```

| bridge 路由类型 | Host `integrations.create` 的 `kind` | 支持的输入                                     |
| --------------- | ------------------------------------ | ---------------------------------------------- |
| `github`        | `github`                             | 分支 push、PR 生命周期事件                     |
| `github-ci`     | `ci`                                 | 已完成的 GitHub Check Run 与 Workflow Run 状态 |
| `ci`            | `ci`                                 | 已归一化的 `check.completed`，附带完整验收证据 |

```sh
tavren webhook-bridge /path/to/bridge.json
curl --fail http://127.0.0.1:8791/up
```

从源码运行时可执行 `bun apps/eta/src/integrations/bridge-main.ts /path/to/bridge.json`。也可以在目标平台构建独立程序。

```sh
bun build --compile apps/eta/src/integrations/bridge-main.ts --outfile tavren-webhook-bridge
./tavren-webhook-bridge /path/to/bridge.json
```

bridge 监听 `127.0.0.1`。外部发送方经由公司批准的 HTTPS 入口访问 `/webhooks/<name>`，反向代理原样转发请求体与签名头。Host 可继续只监听本机。正常转发返回 `202`，忽略的事件返回 `204`，同一事件 ID 携带不同内容返回 `409`。下游拒绝和暂时不可达分别返回 `502`、`503`。请由发送方复送失败的投递。bridge 原始请求体上限为 2 MiB，转发给 Host 的 JSON 上限为 64,000 字节。

## GitHub

在仓库配置 webhook，选择 `application/json` 和对应路由的 secret。`github` 路由订阅 push 与 Pull requests。`github-ci` 路由订阅 Check runs 或 Workflow runs。bridge 使用请求原始字节校验 `X-Hub-Signature-256`，用签名请求体里的仓库名和可选数字 ID 校验范围。此方式只需要 webhook secret。 [GitHub webhook 验签](https://docs.github.com/en/webhooks/using-webhooks/validating-webhook-deliveries) · [事件与有效载荷](https://docs.github.com/en/webhooks/webhook-events-and-payloads)

Tavren 将 GitHub payload 投影为项目事件。GitHub 检查只进入活动记录，正式证据需要 CI 提供下节描述的需求和任务关联。PR 正文和评论留在 GitHub。

## 受信任 CI

发送方将当前 Unix 秒时间写入 `X-Keeltrail-Timestamp`，用 HMAC-SHA256 签名 `时间戳 + '.' + 原始 UTF-8 JSON 字节`，并将小写十六进制摘要以 `sha256=` 为前缀写入 `X-Keeltrail-Signature`。bridge 允许发送方与本机有最多 300 秒时差。重试用新时间戳和签名，保留原事件 ID 和内容。

CI 发送 `type: "check.completed"`。`data.evidence` 包含以下字段。

```json
{
  "requirementId": "REQUIREMENT_ID",
  "expectedRevision": 2,
  "acceptanceId": "ACCEPTANCE_ITEM_ID",
  "taskId": "TASK_ID",
  "runId": "RUN_ID",
  "runKind": "eta_run",
  "repositoryId": "REPOSITORY_ID",
  "commitSha": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
  "checkId": "integration-tests",
  "verdict": "passed",
  "summary": "集成测试通过"
}
```

`runKind` 默认为 `eta_run`。Runner 使用 `runner_delivery`，并将交付记录 ID 填入 `runId`。在启动任务前先关联需求与验收项。任务执行时记录所用需求版本。需求修改后，按新版本继续任务并验证，即使 Git 提交没有变化。已有验收记录可在需求历史中查看，未记录需求版本的旧运行需重新验证后才能提交新证据。

CI 路由先检查允许的仓库和检查名，Host 再判断需求版本、验收项、任务、运行和提交能否形成有效证据。HTTP `202` 表示事件已入库，需求详情中的证据记录表示 Host 已核验关联。签名凭据应由执行实际检查的流水线步骤持有。

已经在受控环境内完成验签的网关也可以直接向 Host 的 `POST /api/workbench/events` 提交相同的归一化 JSON，使用对应项目来源的 `Authorization: Bearer <token>` 和 `Content-Type: application/json`。直接接入的网关应落实相同的仓库、检查和外部项目范围。项目可通过 `workbenchPolicy.save` 的 `inboundReview` 决定如何处理匹配的接入事件。正式验收使用项目验收策略。
