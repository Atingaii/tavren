# 自托管 Tavren

[部署与连接机器](workbench/run.md) 包含从源码运行、常驻安装和故障排查步骤。已启动 Host 时，可以用 `tavren --help` 查看本地版本支持的启动项。

## 监听与反向代理

默认监听 `127.0.0.1:8787`。从别的机器访问时，优先使用 SSH 端口转发，或通过 HTTPS 反向代理转发给回环地址。反向代理需要保留 `Host`、`X-Forwarded-Proto` 并升级 `/ws` 与 `/machines/connect` 的 WebSocket 请求。如果代理改写了 `Host`，将外部网页源地址用 `--allow-origin` 加入 Host 配置。

监听非回环接口时，Host 会启用访问凭据。通过回环地址接入反向代理时，可以用 `--token-file` 启用凭据检查。请限制凭据文件权限。 [访问控制](architecture/access.md)

## 数据与备份

Host 使用 `ETA_DATA_DIR` 选择数据目录。独立的开发实例应当指定独立的数据目录。停止 Host 后可用 `tavren backup` 备份。需要保留 Codex 原生会话时，单独选择相应的会话目录。 [备份与恢复](workbench/backup.md)

## 工作机

常驻 Host 和工作机守护进程使用各自的运行账号。工作机上的原生 CLI、Git 工作目录和会话记录都由该账号管理。 [配对和重连](workbench/run.md#连接工作机) · [工作机协议](architecture/machines.md)
