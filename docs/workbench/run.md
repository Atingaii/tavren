# 运行 Tavren

## 从源码启动

在 macOS 或 Linux 上准备 Bun 1.4.3、Git、curl 和 tar。在仓库根目录运行。

```sh
bun install --frozen-lockfile
bun run workbench:start
```

浏览器和 Host 使用同一端口。默认入口为 [Captain](http://127.0.0.1:8787/captain)。首次启动会下载、校验固定版本的 Native Shell，再构建 Web。使用 `--port` 指定其他端口。通过 `ETA_DATA_DIR` 可让另一实例使用独立数据目录。

```sh
ETA_DATA_DIR="$PWD/var/workbench-dev" bun run workbench:start --port 8790
```

新实例默认使用 `${XDG_DATA_HOME:-$HOME/.local/share}/tavren`。如果新目录还没有建立且本机有上一版本的工作台数据库，Tavren 会继续使用旧数据目录，保留项目、任务和会话。显式指定的 `ETA_DATA_DIR` 优先。

## 配置模型和项目

1. 在 Host 的服务账号下登录你要用的 CLI。已有登录可直接复用。首次启动时，Host 为尚未配置的 Captain 选择本机可用的 Codex，其次选择 Agy。已经选好的模型会保留。
2. 打开 Captain，把本地 Git 仓库添加为项目，说明要实现的行为和验收要求。
3. Host 和已连接工作机上的 Codex、Agy 在通过可用性检查后，会各自自动获得一个执行者。打开 **设置 → 运行方式** 可查看机器、登录情况和可用模型。远程执行者在所属工作机上运行，Captain 在 Host 上运行。
4. 希望 Captain 使用 API 或私有端点时，在 **设置 → 模型服务** 中连接提供方，在 Captain 中选择模型。启用定时知识整理时，另见 [Dreaming 模型配置](knowledge.md)。

## macOS 和 Linux 原生部署

在目标系统及架构上直接安装常驻服务。该命令会构建 Web、打包包含数据库迁移和工作机守护进程的自包含 Host 二进制，原子安装到 `~/.local/bin/tavren`，并在 macOS 的 launchd 或 Linux 的 systemd 中注册 `dev.tavren.host` 用户服务。

```sh
bun run workbench:install
curl -fsS http://127.0.0.1:8787/up
```

如需分步手动打包安装：

```sh
bun run workbench:package
mkdir -p ~/.local/bin
install -m 755 apps/eta/out/host/tavren ~/.local/bin/tavren
~/.local/bin/tavren install-service --host 127.0.0.1 --port 8787
curl -fsS http://127.0.0.1:8787/up
```

Runner 是独立的执行服务。需要运行 Runner 时，先启动其服务。在调用 `install-service` 的同一终端中设置 `WORKBENCH_RUNNER_SOCKET`，Host 会将此路径写入服务配置。 [Runner 安装及配置](runner.md)

在 Mac 上访问另一台机器的回环地址时，从 Mac 运行 SSH 端口转发命令。

```sh
ssh -N -L 8787:127.0.0.1:8787 user@server
```

## 连接工作机

从 **设置 → 机器** 添加工作机。通过 SSH 安装时，Host 会用 SSH 回传的工作机指纹核对注册记录。指纹完全匹配后自动完成配对。复制命令到另一台机器手动安装时，首次配对需核对并确认指纹。已经注册的工作机在断线后使用原身份重连。

工作机必须能连接 Host 的安装地址。由反向代理接入时，确保它转发 `/machines/connect` 的 WebSocket 升级请求。 [工作机与守护进程](../architecture/machines.md)

## 排查启动

- Web 构建失败时，运行 `bun run workbench:build` 查看构建错误。可用 `ETA_NSH` 指向匹配版本的 Native Shell。
- 页面不可达时，检查 Host 启动日志并请求 `/up`。macOS 可用 `launchctl print "gui/$(id -u)/dev.tavren.host"` 检查服务，Linux 可用 `journalctl --user -u dev.tavren.host` 查看日志。
- Codex 无法执行时，在工作机的服务账号下运行 `codex login status`，再检查任务绑定的机器。
- 可运行 `tavren uninstall-service` 取消 Host 自启动并停止服务。需要迁移或恢复数据时，先停止使用该数据目录的进程。 [备份与恢复](backup.md)
