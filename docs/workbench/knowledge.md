# 工程知识库和 Dreaming

知识库按项目保存原始资料快照、待审候选和已发布版本。工作区操作人在 WebSocket 上可以查找这些记录。创建候选需要引用源资料或项目事件。发布、拒绝和回滚使用独立操作，回滚会产生一条新的版本。

## 启用和验证

1. 为 Dreaming 配置可读取该项目资料的模型服务。默认使用 Captain 的托管模型，Captain 切换到 CLI 后会沿用原托管模型。如果 Captain 从首次启动就使用 CLI，请通过 `knowledge.setDreamingModel` 指定已经配置的模型服务。
2. 在项目设置每日或深度整理计划。计划使用例程的时区和日期格式。可以设置每日 03:00 和每周日。开启计划同时允许该项目的源内容进入指定模型的上下文。
3. 等待计划时间，或通过 Host WebSocket 的 `knowledge.run` 触发一次整理。检查结果、版本引用和依据后再发布。
4. 查阅 `<data-dir>/engineering-home/projects/<project-id>/knowledge/` 中的 Markdown。发布和回滚会在本地 Git 仓库创建相应提交。可以使用 Git 查看变更历史。

Host 启动后继续处理停机期间到期的项目。每次处理最多 30 条新事件。失败会保留原进度并稍后重试。已认领的运行有到期时间，迟到的模型结果无法提交。模型看见规格版本、文档文本摘录和证据事件。二进制文档保留版本及元数据，模型提示只包含其中的事件元数据。

每个项目的正式版本以 SQLite 为准。Git 失败时，批准的版本仍可查阅，Git 会继续消费待提交事件。查看 `gitCheckpoint` 可核对镜像进度。Git 仓库和提交保存在 Host 的数据目录下。

## 调用和检查

所有操作可通过已认证的 Host WebSocket `knowledge` 目标调用。

| 操作                                                     | 用途                                                                                                                       |
| -------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `list`、`history`、`source`、`sources`                   | 查询知识、历史版本和原始资料。                                                                                             |
| `candidates`、`propose`、`publish`、`reject`、`rollback` | 审查、发布、拒绝和恢复。                                                                                                   |
| `status`、`configure`、`run`                             | 管理 Dreaming 计划并查看运行记录。                                                                                         |
| `setDreamingModel`                                       | 传入 `{"model":"提供方:模型"}` 为工作台选择整理模型。传入 `{"model":null}` 恢复默认选择。`status` 返回当前模型和可用状态。 |
| `activity`、`sync`                                       | 查询项目事件并主动重试 Git 同步。                                                                                          |
| `retrospective`                                          | 查看项目的任务运行、严格续接、首次证据检查、人工答复和 Runner 操作计数。                                                   |

深度整理会读取最近七天的复盘计数。首次检查以同一需求版本、验收项、仓库和检查 ID 的首份有效原创证据为样本。人工答复仅统计能关联任务 Session 的已回答问题。Runner 计数按 Crew、操作和结果记录。

Agent 通过 `search_project_knowledge` 和 `read_project_knowledge` 查阅已发布版本。任务和项目会话的阅读范围由 Host 根据会话归属确定。Captain 可按项目 ID 查询选中的项目。两种工具都会返回可定位的来源引用。

```sh
bun run --cwd apps/eta test test/workbench-knowledge.test.ts
```
