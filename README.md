<p align="center">
  <img
    src="apps/client/assets/Tavren-Logo.svg"
    width="72"
    height="72"
    alt="Tavren"
  >
</p>

<h1 align="center">Tavren</h1>

<p align="center">
  <strong>One Captain for the work of an engineering team.</strong>
</p>

<p align="center">
  A self-hosted web workbench for taking a requirement from its first brief to verified delivery, and picking up the same work months later.
</p>

<p align="center">
  <a href="#quick-start">Quick start</a> ·
  <a href="#how-the-team-is-organized">How it works</a> ·
  <a href="#documentation">Docs</a> ·
  <a href="README.zh-CN.md">简体中文</a>
</p>

![Tavren’s web workbench showing a project, a versioned requirement, and its acceptance evidence](docs/assets/tavren-workspace.png)

## Start with the outcome

You want a delivery service to retry failed events without sending a duplicate. You tell Captain what should change, link the spec, and identify the checks that would make the change safe to accept.

The requirement holds the brief, revisions, and acceptance criteria. Work can be split into implementing the retry queue, wiring the command-line interface, and reviewing the behavior. Codex can implement one task while Antigravity handles another. A review can wait for both tasks. The resulting commit and check results go back to the requirement as evidence.

A week later, you ask Captain to adjust the retry limit. The original task still points to its native thread and earlier runs. For an eligible Codex task on the Host, use the reopen action with the current code baseline to continue the same thread against the revised requirement.

## Quick start

Use macOS or Linux with **Bun 1.4.3**, Git, curl, and tar.

```sh
git clone https://github.com/Atingaii/tavren.git
cd tavren
bun install --frozen-lockfile
bun run workbench:install
curl -fsS http://127.0.0.1:8787/up
```

Open **[Captain](http://127.0.0.1:8787/captain)**. Configure its model under **Settings → Model services**, select that model in Captain, and add a local Git repository as a project. In **Settings → Runtimes**, choose an available CLI to create a worker on that machine. Give Captain a first task with an observable result, such as adding a regression test and bringing back the test output.

The installer builds the Web client and Host, installs `~/.local/bin/tavren`, and registers `dev.tavren.host` as a user service with **launchd** on macOS or **systemd** on Linux. For a temporary, foreground evaluation, use `bun run workbench:start` after installing dependencies. Closing the browser leaves the Host running.

## How the team is organized

Tavren borrows the useful part of a matrix organization. **Projects and requirements own delivery. Specialist roles are assigned across projects when needed.** Captain coordinates from one conversation. Workers carry out the assignments in their own execution contexts.

```mermaid
flowchart TB
    User["You · goals, decisions, acceptance"] --> Captain["Captain · one coordination conversation"]
    Captain --> Project["Project · repositories, policies, knowledge"]
    Project --> Requirement["Requirement · revisions and acceptance"]
    Requirement --> A["Task · implementation"]
    Requirement --> B["Task · independent review"]
    A --> Native["Native worker · persistent thread"]
    B --> Specialist["Specialist worker or Runner crew"]
    Native --> Evidence["Delivery · commit and check results"]
    Specialist --> Evidence
    Evidence --> Requirement
    Evidence --> Knowledge["Project knowledge · sources and reviewed updates"]
```

| Part                        | What it is responsible for                                                                                                                                                                |
| --------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **You**                     | Set goals, make business decisions, and confirm formal acceptance where the project requires it.                                                                                          |
| **Captain**                 | Read project context, help plan work, delegate within project policy, track results, and surface blockers or decisions. The activity panel keeps those items within reach.                |
| **Project and requirement** | Keep repositories, policies, and knowledge with the project. Keep the brief, documents, revisions, and acceptance with the requirement.                                                   |
| **Task and native thread**  | Give a worker a specific outcome and a persistent execution context. A role such as reviewer can use the runtime that fits the assignment.                                                |
| **Runner crew**             | Bring together multiple specialists for a task that needs direct coordination. Tavren can show the crew’s activity and read-only terminal output. Runner is optional and runs separately. |
| **Host**                    | Record and enforce execution state, dependencies, permissions, thread bindings, and acceptance checks.                                                                                    |

This structure supports three common ways of working.

- **Continue one task.** Ask Captain to follow up on yesterday’s change. An eligible Codex task on the Host can take another run on its saved thread.
- **Coordinate several roles.** Let implementation, testing, and review run as dependent tasks. For a tighter collaboration, assign a Runner crew to a task and follow its members from that task. A supported mission can continue with its original member sessions.
- **Move several projects forward.** Work in separate tasks can run concurrently within the configured capacity. Attempts against the same primary task thread are serialized.

Projects, requirements, and tasks are records. Tavren can retrieve the relevant work and sources when Captain needs them. You can open the underlying requirement, run history, or evidence yourself whenever a summary needs a closer look.

## Design decisions

### Make the requirement the record of delivery

A requirement gathers the product brief, linked documents and versions, criteria, and related tasks. A task identifies a piece of work with its own outcome. Checklists show progress within that work. Requirement revisions give a follow-up change an explicit version, so earlier work and evidence remain traceable.

### Give continued work a durable execution context

A **task** is the assignment, a **run** is one attempt, and a **thread** is the provider’s persistent session. They have separate identities. Strict resume applies to eligible Codex tasks on the Host. Tavren uses the saved session, machine, worktree, and Git baseline. A missing thread or a baseline mismatch blocks continuation and surfaces the reason. To reopen previously delivered work, use the task’s reopen action and supply the current base commit.

### Make completion observable

Task completion records progress. Formal requirement acceptance checks the selected candidate commit against evidence for the current revision. For example, an earlier test can remain visible in the history after the requirement changes, while the new revision gets its own applicable evidence. The requirement view links the outcome to the work and the checks that supported it.

### Turn delivery history into project knowledge

Project Knowledge keeps sources and published versions. Opt-in **Dreaming** runs on a project schedule and proposes updates grounded in changes to specs, documents, and evidence. An operator can inspect sources, publish or reject suggestions, and roll back earlier knowledge. Published Markdown is mirrored to a local Git repository for a separate history of knowledge changes.

### Keep the browser focused on the next action

Captain is the usual entry point. The project tree, workspace tabs, and activity panel sit near the conversation. Open a task or a requirement when you need the exact revision, thread, or evidence. On a keyboard, use `⌘K` on macOS or `Ctrl+K` elsewhere to find and open a destination.

## Your machines and model accounts

|                          | Where it runs                                                                                                                 | How it authenticates                                                                                                                                                         |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Captain and Dreaming** | The Tavren Host coordinates the work and calls the configured model service.                                                  | Set up an API-compatible endpoint or explicitly authorize a supported account in **Model services**.                                                                         |
| **Native workers**       | On the Mac, Linux host, or enrolled worker machine with the code. Tavren discovers supported CLIs when the machine is online. | Reuse the CLI login already available to that machine’s service user. Discovery and using that login keep the credentials on the machine and add no second provider sign-in. |

With built-in SSH enrollment, Tavren checks the daemon identity returned by the authenticated SSH connection and pairs automatically when it matches. Manual enrollment and older daemons can require a first-time fingerprint check. Enrolled machines reconnect with their existing identity. For a Host bound to loopback on another machine, forward its port from your Mac or Linux client.

```sh
ssh -N -L 8787:127.0.0.1:8787 user@server
```

## A tested delivery

In an isolated **Delivery Ledger** repository, Codex implemented a persistent event queue, resumed its original native thread after two interruptions, and Antigravity delivered the CLI and completed a separate review. The exercise passed two unit tests and eight independent acceptance checks. The Web UI recorded evidence against a Git commit and completed formal acceptance with all three criteria satisfied. This exercise used native workers.

## Documentation

| Guide                                                 | What it covers                                                       |
| ----------------------------------------------------- | -------------------------------------------------------------------- |
| [Installation](INSTALL.md)                            | Build and install the Host service on macOS or Linux.                |
| [Running Tavren](docs/workbench/run.md)               | Configure models, connect worker machines, and troubleshoot startup. |
| [Web workbench](docs/workbench/ui.md)                 | Use Captain, requirements, tasks, and execution history.             |
| [Knowledge and Dreaming](docs/workbench/knowledge.md) | Schedule project knowledge work and review or roll back changes.     |
| [Runner](docs/workbench/runner.md)                    | Install the optional execution service and configure a crew.         |
| [GitHub and CI](docs/workbench/integrations.md)       | Link external checks and code review to project evidence.            |
| [Backup and restore](docs/workbench/backup.md)        | Preserve the Host’s data, artifacts, and native execution context.   |
| [Development](docs/development.md)                    | Build, check, and test the repository locally.                       |

## License and acknowledgements

Tavren is released under the [MIT License](LICENSE). Thanks to the [Eta](https://github.com/0xfe-project/eta) contributors for the open-source host and client foundation. See [Third-party notices](THIRD_PARTY_NOTICES.md) for bundled dependencies and their licenses.
