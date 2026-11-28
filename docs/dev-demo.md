# 演示 Tavren

在源码根目录为演示创建独立数据目录。以下命令在本机 18800 端口启动 Host。

```sh
bun install --frozen-lockfile
bun run workbench:build
ETA_DATA_DIR="$PWD/var/tavren-demo" bun run workbench:start --host 127.0.0.1 --port 18800
```

打开 [演示工作台](http://127.0.0.1:18800/captain)。如果在另一台机器上演示，可以使用 SSH 将远端的回环端口转发到浏览器所在机器。

```sh
ssh -N -L 18800:127.0.0.1:18800 user@demo-host
```

用演示项目和测试凭据完成需要展示的步骤。结束后在对应终端停止 Host 和端口转发。 [自托管配置](self-hosting.md)
