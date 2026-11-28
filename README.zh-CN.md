<p align="center">
  <img
    src="apps/client/assets/Tavren-Logo.svg"
    width="64"
    height="64"
    alt="Tavren 标志"
  />
</p>

<h1 align="center">Tavren</h1>

<p align="center">
  自托管 AI 工程工作台，以 Captain 为核心串联需求、任务执行与项目知识库。
</p>

<p align="center">
  <a href="README.md">English</a> · <strong>简体中文</strong>
</p>

---

Tavren 是面向个人与工程团队的自托管 AI 研发工作台。你通过 **Captain** 统一委派工作、管理需求修订并处理待决策事项；任务会保留原生执行线程与验收证据，后续迭代可直接在原任务上下文中继续推进。

## 核心能力

- **以 Captain 为中心的工作区**：宽敞的单一主对话窗口，搭配按需展开的**活动与待处理**侧栏，集中呈现待决策、待审批、进行中的委派与近期交付。
- **需求与验收闭环**：按项目维护需求版本、来源证据、验收标准与关联任务交付记录。
- **任务与 Runner 协作**：支持看板、列表与计划视图，保留执行日志、持久原生线程以及 Runner 成员的只读实时 PTY 终端视图。
- **项目知识库与 Dreaming**：支持项目级知识检索与来源溯源、待确认知识候选的审查/发布/回滚，以及 Dreaming checkpoint 与定时调度管理。
- **项目级委托策略**：按项目独立配置委托与校验权限，实时同步主机策略版本。
- **多机本地运行时协同**：自动发现已连接在线机器上的原生 CLI 运行时，将工作智能体直接调度到代码所在机器。

## 快速开始（macOS 与 Linux）

在 macOS 或 Linux 上准备 **Bun 1.4.3**、**Git**、**curl** 和 **tar**。

克隆仓库并安装依赖：

```sh
git clone https://github.com/Atingaii/tavren.git
cd tavren
bun install --frozen-lockfile
```

### 安装为本机常驻服务（推荐）

一条命令完成 Web 界面构建、自包含 Host 二进制编译、安装至 `~/.local/bin/tavren` 并注册 `dev.tavren.host` 用户级后台服务（macOS 使用 `launchd`，Linux 使用 `systemd --user`）：

```sh
bun run workbench:install
```

验证服务健康状态并打开浏览器：

```sh
curl -fsS http://127.0.0.1:8787/up
```

访问入口：**[http://127.0.0.1:8787/captain](http://127.0.0.1:8787/captain)**

### 临时从源码启动

如果希望在不安装后台服务的情况下试用或开发：

```sh
bun run workbench:start
```

可通过 `--port` 和 `ETA_DATA_DIR` 运行独立数据目录的实例：

```sh
ETA_DATA_DIR="$PWD/var/workbench-dev" bun run workbench:start --port 8790
```

## 本地运行时登录与 Captain 模型服务的区别

Tavren 清晰区分“工作机上的本地 CLI 运行时”与“Captain 主机级模型服务”两类账号边界：

- **已连接机器的本地运行时（自动发现，不复制凭据）**：
  - 主机或守护进程机器上线后，Tavren 会自动探测该机器上已安装的 CLI 运行时（如 Codex、Claude Code、OpenCode、Pi、Antigravity 及自定义 ACP 外部智能体），并展示在 **设置 → 运行方式**。
  - 本地运行时直接复用该机器服务账号下已有的 CLI 登录状态；Tavren 不会导入、复制或代为刷新本机 CLI 凭据。
  - 对任意处于“可用”状态的运行时点击 **使用此运行时**，即可进入新建智能体表单并预填该运行时、目标机器及运行时默认模型。
- **Captain 的独立模型服务**：
  - Captain 自身的编排对话与项目知识 Dreaming 使用 **设置 → 模型服务** 中配置的模型（OpenAI 兼容接口、Ollama/LM Studio 等本地端点、API Key 或显式授权的订阅账号）。
  - 在模型服务中选择 **Codex** 时，界面会明确提供「使用已登录的运行时」（跳转到运行方式）与「授权为 Captain 的模型账号」两个选择，绝不在点选时自动触发 OAuth 登录。

## 部署路径与连接工作机

- **可执行文件**：`~/.local/bin/tavren`
- **后台用户服务**：`dev.tavren.host`（macOS 为 `launchd`，Linux 为 `systemd --user`）
- **数据目录**：默认位于 `${XDG_DATA_HOME:-$HOME/.local/share}/tavren`，显式设置的 `ETA_DATA_DIR` 优先。若新目录尚未创建且本机已有旧版工作台数据库，Tavren 会继续沿用旧目录以保留既有项目、任务和对话。
- **通过 SSH 连接工作机**：在 **设置 → 机器** 中使用内置 SSH 安装时，Host 会校验随已认证 SSH 连接回传的精确守护进程公钥注册证明，当前匹配版本无需重复审批；旧版守护进程或手动复制命令安装仍需首次核对终端指纹。安装完成后的状态严格对应 `machines.list` 的实时状态（在线、等待批准或离线）。
- **远程回环访问**：通过 SSH 端口转发访问远端机器上的 Tavren：

  ```sh
  ssh -N -L 8787:127.0.0.1:8787 user@server
  ```

## 常见问题排查

- **页面无法访问**：先请求 `curl -fsS http://127.0.0.1:8787/up`。macOS 运行 `launchctl print "gui/$(id -u)/dev.tavren.host"`，Linux 运行 `journalctl --user -u dev.tavren.host` 查看服务状态与日志。
- **Web 构建异常**：运行 `bun run workbench:build` 查看具体报错；必要时可通过 `ETA_NSH` 指定匹配版本的 Native Shell。
- **本地 Codex 运行时不可用**：在对应工作机的服务账号下运行 `codex login status`，并在 **设置 → 机器** 与 **设置 → 运行方式** 确认机器在线且状态可用。
- **卸载常驻服务**：运行 `~/.local/bin/tavren uninstall-service`。执行数据迁移或恢复前，请先停止占用该数据目录的进程。

## 文档索引

- [安装与常驻部署](INSTALL.md)
- [运行 Tavren 与连接机器](docs/workbench/run.md)
- [Captain、需求与任务界面](docs/workbench/ui.md)
- [项目知识库与 Dreaming](docs/workbench/knowledge.md)
- [Runner 协作与交付](docs/workbench/runner.md)
- [GitHub 与 CI 事件集成](docs/workbench/integrations.md)
- [离线备份与恢复](docs/workbench/backup.md)
- [开发指南](docs/development.md)

## 许可与致谢

本项目采用 [MIT 许可](LICENSE) 发布。

Tavren 的 Host 与客户端基础设施源自开源项目 [Eta](https://github.com/0xfe-project/eta) 及其贡献者的工作，谨此致谢。随程序分发的第三方组件适用各自许可，详见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。
