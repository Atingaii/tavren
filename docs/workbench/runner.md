# Runner 协作执行

Tavren 为每个 Runner 任务创建独立的 Git worktree。它将一次任务绑定到一个持久 Mission，并登记每个成员的 Runner Session 和原生线程。原生线程标识缺失、成员替换或工作区改变时，工作台会给出原因并保留绑定。

## macOS 本机部署

安装脚本会构建固定版本的 CLI 和 daemon。先安装 Xcode Command Line Tools 和 Rust/Cargo。以下命令为当前登录的 macOS 用户安装服务。

```sh
scripts/install-workbench-runner.sh
install -d "$HOME/Library/LaunchAgents"
install -m 0644 deploy/launchd/io.tavren.runnerd.plist \
  "$HOME/Library/LaunchAgents/io.tavren.runnerd.plist"
launchctl bootstrap "gui/$(id -u)" \
  "$HOME/Library/LaunchAgents/io.tavren.runnerd.plist"
launchctl print "gui/$(id -u)/io.tavren.runnerd"
export WORKBENCH_RUNNER_SOCKET="$HOME/Library/Application Support/Tavren/runnerd.sock"
"${XDG_DATA_HOME:-$HOME/.local/share}/engineering-workbench/bin/runner" status --json
```

`io.tavren.runnerd` 使用独立的 socket 和数据目录。数据与日志位于 `~/Library/Application Support/Tavren/Runner`。为 Tavren Host 设置上面同一个 `WORKBENCH_RUNNER_SOCKET`。如果启动 Host 的方式是另一项 LaunchAgent，请在其配置中使用该 socket 的绝对路径。Runner 本身从 LaunchAgent 的 `PATH` 查找工作成员的可执行文件，使用自定义安装路径时请同步调整服务文件。 从上一版本升级且继续使用已启动的 Runner 时，可将 `WORKBENCH_RUNNER_SOCKET` 指向现有 socket。

## Linux 本机部署

从仓库执行以下命令。安装脚本下载固定版本的 MIT Runner 源码，核对 SHA-256，然后构建 CLI 和 daemon。需要系统安装 `git`、`curl`、`tar`、Rust/Cargo 和编译工具链。

```sh
scripts/install-workbench-runner.sh
install -D -m 0644 deploy/systemd/workbench-runner.service \
  "${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user/workbench-runner.service"
systemctl --user daemon-reload
systemctl --user enable --now workbench-runner.service
export WORKBENCH_RUNNER_SOCKET="$XDG_RUNTIME_DIR/engineering-workbench-runner/runnerd.sock"
"${XDG_DATA_HOME:-$HOME/.local/share}/engineering-workbench/bin/runner" status
```

为 Tavren Host 设置同一个 `WORKBENCH_RUNNER_SOCKET`。若使用不同的 `XDG_DATA_HOME` 或安装前缀，把 `workbench-runner.service` 的 `ExecStart` 改成实际路径。

使用安装后的 `runner` CLI 配置工作台 daemon 内的角色和 Crew。命令接口和模板格式见 Runner 参考文档。开任务时选择已配置的 Crew，工作台会使用该任务所属项目与 worktree。停止后可在同一 Mission 内明确续接 Codex 或 Claude Code 成员。 [Runner CLI](https://github.com/yicheng47/runner/blob/e6d49287de1d9220b5e8aab90882343c3795748c/docs/guide/reference/cli.md)

## 保存交付证据

Mission 进入可交付状态且 worktree 已提交全部改动后，调用 `runner.captureDelivery`，传入 `taskId` 与 `repositoryId`。返回的 `id` 指向已核对的 Mission、任务和 Git 提交。将它用作 `requirements.recordEvidence` 的 `runId`，同时设置 `runKind` 为 `runner_delivery`。验收还需要在当前需求版本选定同一个 Git 提交，并为相应验收项保存通过的检查证据。

工作台在首次启动或发送新任务消息时保存关联需求版本。需求修订后，先续接同一 Mission，向成员发送新版本的工作要求，再保存交付证据。沿用旧的消息请求 ID 时，原请求的需求版本继续有效。未修改的验收项可以在修订时明确沿用历史证据。

## 查看任务终端

已登录的工作台可用 `runner.openTerminal` 查看当前任务绑定成员的终端快照。`runner.readTerminal` 从返回的游标读取增量，快照与增量均为 Base64 编码的 PTY 字节。收到 `reset` 时重新打开终端以获取当前快照。`runner.closeTerminal` 关闭视图，空闲视图也会在 30 秒后关闭。此终端用于查看输出，通过任务的消息入口向协作组发送指令。

## 原生 daemon 集成验证

可以用安装脚本生成的 daemon 运行以下测试。测试启动独立的 Runner，验证成员进程、任务终端的快照和实时输出、消息投递、缺失会话拒绝恢复、两名成员的原会话续接，以及 daemon 重启后保持同一组会话。成员使用测试用的本地模拟 CLI，测试无需模型服务凭据。

```sh
WORKBENCH_RUNNER_TEST_BINARY="${XDG_DATA_HOME:-$HOME/.local/share}/engineering-workbench/bin/runnerd" \
  bun run --cwd apps/eta test test/runner-native.test.ts
```

## 故障恢复

- 启动回执丢失后，按固定请求标记、Crew 和 worktree 查找已创建的 Mission。
- 消息回执丢失后，从投递前保存的事件位置查找精确匹配的记录。确认表示 Runner 已写入事件。验收仍要核对代码和测试证据。
- 停止的成员会先逐一校验。开始恢复后如果只恢复部分成员，工作台保留结果未知，待成员状态可以核对后再继续。
- 两份服务配置都将 `WORKBENCH_RUNNER_SOCKET` 传给 Runner 本身。它要与 daemon 的 `--endpoint` 一致。补丁用这一配置识别工作台服务，daemon 重启后等工作台验证和续接旧会话。
- 上游 Runner 的恢复可能在旧会话不可用时启动新对话。工作台使用固定版本补丁提供的精确恢复接口。服务配置关闭了 Runner 的用量遥测。
