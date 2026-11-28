# 构建 Tavren

## Web 与 Host

从同一 Git 提交构建前端和 Host。在目标系统与架构打包，Host 正常启动后通过 `--version --json`、`/up` 及 `/version` 核对提交和 Web 构建。

```sh
bun install --frozen-lockfile
bun run check
bun run workbench:build
bun run workbench:package
apps/eta/out/host/tavren --version --json
```

使用 [常驻服务说明](workbench/run.md#macos-和-linux-原生部署) 安装本地构建。在 GitHub 仓库核对实际已发布的版本与资产。构建成功和推送提交分别验证。

## Pre-releases

数据库迁移参与跨版本检查。后续构建必须保留已应用的迁移文件及内容。旧的候选版本可以在隔离数据目录运行，再用新构建检查启动和数据完整性。发布升级前备份真实数据。 [离线备份](workbench/backup.md)

GitHub 工作流保留 Host 与桌面客户端的独立流水线。修改发布流程时，以工作流中的平台、产物名、可用凭据和升级矩阵为准。 [Host 工作流](../.github/workflows/release.yml) · [客户端工作流](../.github/workflows/release-desktop.yml) · [升级矩阵](../.github/workflows/upgrade-cross.yml)
