# 安装 Tavren

在 macOS 或 Linux 上准备 Bun 1.4.3、Git、curl 和 tar。检出项目后，在仓库根目录运行。

```sh
bun install --frozen-lockfile
bun run workbench:start
```

在浏览器打开 [Captain](http://127.0.0.1:8787/captain)。页面能打开且 `curl -fsS http://127.0.0.1:8787/up` 返回 `ok` 时，Host 已就绪。

需要在登录时自动启动，或要在机器上运行编译后的二进制时，按照 [安装常驻服务](docs/workbench/run.md#macos-和-linux-原生部署) 操作。模型选择、工作机连接和故障排查也在同一份指南中。
