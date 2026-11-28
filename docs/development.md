# Tavren 开发

## 构建与检查

运行需要 Bun 1.4.3。全量检查还需要项目声明的 Node 版本，以及 Python 相关包使用的 uv。

```sh
bun install --frozen-lockfile
bun run workbench:build
ETA_DATA_DIR="$PWD/var/workbench-dev" bun run workbench:start --port 8790
```

运行 `bun run check` 检查整个仓库，或运行 `bun run check:affected` 按改动范围检查。[本机部署](workbench/run.md) 提供更多运行参数。

## 代码入口

| 路径                        | 职责                                               |
| --------------------------- | -------------------------------------------------- |
| `apps/eta`                  | Host、WebSocket、Captain、项目数据、任务与执行协调 |
| `apps/client`               | Web 和原生客户端所用的界面                         |
| `apps/daemon`               | 连接 Host 的工作机守护进程                         |
| `apps/tui`                  | 终端客户端                                         |
| `packages/client-contracts` | Host 与客户端使用的类型及状态结构                  |
| `packages/eta-*`            | 会话、运行时和服务基础包                           |

## 参考

- [界面设计](../DESIGN.md)
- [进程与代码结构](architecture/overview.md)
- [WebSocket 协议](architecture/wire-protocol.md)
- [工作机](architecture/machines.md)
- [离线备份](workbench/backup.md)
- [构建和发布](release.md)
