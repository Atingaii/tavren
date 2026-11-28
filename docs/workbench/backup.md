# Tavren 离线备份与恢复

停止提供该数据目录的 Tavren Host。在 Linux 用户服务上可运行 `systemctl --user stop dev.tavren.host`。如果同一工作区还有 Runner、Codex 或 Git 作业，先确认它们已退出或停止写入。备份只读取本机数据。

```sh
tavren backup /srv/backups/tavren-2026-11-28
ETA_DATA_DIR=/srv/restore/tavren tavren restore /srv/backups/tavren-2026-11-28
```

备份和恢复的目标须为空目录或尚未创建。备份路径的父目录须已存在。除非显式指定 `ETA_DATA_DIR`，操作使用 Tavren 默认数据目录，和 Host 启动时一致。恢复完成后再启动 Host。

如需保存原生会话，可为备份附上选定目录。以下用 Codex 的活动会话举例。每个目录使用不同的名称，添加多个目录时重复传入 `--native`。

```sh
tavren backup /srv/backups/tavren-2026-11-28 --native codex-sessions="$HOME/.codex/sessions"
tavren restore-native /srv/backups/tavren-2026-11-28 codex-sessions /srv/restore/codex-sessions
```

原生副本恢复到显式指定的空目录。目标是否为运行时实际使用的目录由安装位置和账户决定。运行时在恢复期间应保持停止。

## 备份内容

- SQLite 快照包含数据库、迁移记录及 WAL 中已提交的数据。备份用 SQLite 生成独立副本，并运行 `PRAGMA integrity_check`。
- Host 的会话和原生线程绑定、附件、交付资料、工作树文件与知识 Git 仓库按目录保存。Host 密钥也保存在这一私有备份中，以便恢复已有加密设置。限制备份文件的访问权限。
- 可明确指定独立的原生运行时会话目录，并分别恢复其中一个命名副本。选择会话目录时将供应商账户配置、登录缓存和凭据留在原环境；备份遇到常见账户或密钥文件会失败。
- 备份忽略 Host 运行记录、临时运行目录、升级备份及 SQLite 的 WAL、SHM 或回滚日志文件。树内可解析的相对符号链接保持为链接，越界或悬空链接会中止操作。

备份先在目标所在文件系统生成并校验临时目录，最后一次移动发布。恢复会重新校验每个文件的 SHA-256、目录和链接，以及 SQLite 完整性。发生错误时清理临时目录。已有非空目录保留原样。一份备份清单可发现误删和数据损坏，备份位置本身仍需可信。

## 会话和 Git 的恢复边界

备份保留原数据目录路径。要继续原生会话，请在原运行账号和兼容版本下恢复会话目录，并保留同一绝对工作目录。需要备份项目 Git 仓库时，请将项目仓库本身及其工作树登记一并纳入独立的仓库备份。Host 中的工作树文件保留本地修改，Git 仍通过原项目仓库管理关联分支和工作树。迁移到其他账户或改变路径时，应先检查绑定能否恢复，再开始执行。

从独立数据目录恢复可以验证数据库和文件。使用原工作目录实测一次旧任务续接，可以验证完整的会话恢复链路。
