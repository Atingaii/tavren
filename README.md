<p align="center">
  <img
    src="apps/client/assets/Tavren-Logo.svg"
    width="64"
    height="64"
    alt="Tavren logo"
  />
</p>

<h1 align="center">Tavren</h1>

<p align="center">
  Self-hosted AI engineering workbench centered on Captain, Requirements, Tasks, and Project Knowledge.
</p>

<p align="center">
  <strong>English</strong> · <a href="README.zh-CN.md">简体中文</a>
</p>

---

Tavren is a self-hosted engineering workbench where **Captain** acts as your single coordination dialogue across requirements, multi-step tasks, worker machines, and project knowledge. Tasks keep their persistent native threads and verification evidence so follow-up revisions resume in context instead of starting over.

## Key Capabilities

- **Captain-first workspace**: One focused primary dialogue with an on-demand **Activity & Pending** inspector for decisions, approvals, active delegations, and deliverables.
- **Requirements & acceptance tracking**: Manage versioned requirements, source references, acceptance criteria, and linked delivery evidence per project.
- **Tasks & Runner collaboration**: Track tasks across Board, List, and Plan views with execution logs, persistent native threads, and a read-only live PTY view for Runner crew sessions.
- **Project Knowledge & Dreaming**: Browse and search project knowledge with source attribution, review or roll back candidate updates, and inspect Dreaming checkpoints and schedules.
- **Per-project delegation policies**: Control how work is delegated and verified for each project without static overrides.
- **Multi-machine native runtimes**: Automatically discover installed CLI runtimes on connected machines and dispatch worker agents where your code lives.

## Quick Start (macOS & Linux)

Prerequisites on macOS or Linux: **Bun 1.4.3**, **Git**, **curl**, and **tar**.

Clone the repository and install dependencies:

```sh
git clone https://github.com/Atingaii/tavren.git
cd tavren
bun install --frozen-lockfile
```

### Persistent Background Service (Recommended)

Build the Web UI, compile the self-contained host binary, install it to `~/.local/bin/tavren`, and register the `dev.tavren.host` user service (`launchd` on macOS, `systemd --user` on Linux):

```sh
bun run workbench:install
```

Verify the host is up and open Captain in your browser:

```sh
curl -fsS http://127.0.0.1:8787/up
```

Open: **[http://127.0.0.1:8787/captain](http://127.0.0.1:8787/captain)**

### Temporary Source Run

To evaluate or run Tavren directly from source without installing a background service:

```sh
bun run workbench:start
```

You can isolate a separate instance with `--port` and `ETA_DATA_DIR`:

```sh
ETA_DATA_DIR="$PWD/var/workbench-dev" bun run workbench:start --port 8790
```

## Runtime Accounts vs. Captain's Model Service

Tavren keeps machine-local CLI runtimes and Captain's host-level model gateway strictly separate:

- **Native runtimes on connected machines (automatic discovery, no credential copying)**:
  - Whenever the primary host or a connected daemon machine is online, Tavren automatically probes available CLI runtimes (such as Codex, Claude Code, OpenCode, Pi, Antigravity, and configured ACP external agents) and lists them under **Settings › Runtimes**.
  - Native runtimes reuse the CLI login already present under that machine's service user. Tavren does not import, copy, or refresh native CLI credentials.
  - Select **Use this runtime** on any available runtime to create a worker agent prefilled with that runtime, machine, and native default model.
- **Captain's built-in model service**:
  - Captain's own coordination turns and project Knowledge Dreaming use a model configured under **Settings › Model services** (OpenAI-compatible APIs, local endpoints such as Ollama/LM Studio, gateway API keys, or an explicitly authorized account).
  - Selecting **Codex** under **Model services** lets you choose explicitly between jumping to your signed-in native runtime under **Runtimes** or starting device-code authorization for Captain's model account; it never triggers OAuth automatically.

## Deployed Paths & Machine Onboarding

- **Installed binary**: `~/.local/bin/tavren`
- **Background service**: `dev.tavren.host` (`launchd` user agent on macOS, `systemd --user` unit on Linux)
- **Data directory**: `${XDG_DATA_HOME:-$HOME/.local/share}/tavren` by default, or `ETA_DATA_DIR` when explicitly set. If the new directory does not yet exist and an earlier local workbench database is present, Tavren continues reading the existing directory so projects, tasks, and conversations are preserved.
- **Connecting machines over SSH**: Under **Settings › Machines**, built-in SSH setup validates the exact public daemon enrollment proof carried over the authenticated SSH connection, allowing a current matching daemon to connect without repeated approval. Older daemons or a manually copied enrollment command require first-time fingerprint verification. Live status in the install view follows `machines.list` (`online`, `awaiting approval`, or `offline`).
- **Accessing a remote host from macOS/Linux**: Forward the loopback port over SSH:

  ```sh
  ssh -N -L 8787:127.0.0.1:8787 user@server
  ```

## Troubleshooting

- **Host not reachable**: Check `curl -fsS http://127.0.0.1:8787/up`, then inspect service status with `launchctl print "gui/$(id -u)/dev.tavren.host"` (macOS) or `journalctl --user -u dev.tavren.host` (Linux).
- **Web build issues**: Run `bun run workbench:build` to inspect build errors. Set `ETA_NSH` if pointing to a local matching Native Shell binary.
- **Native Codex runtime unavailable**: Run `codex login status` under the target machine's service account, verify the machine is online under **Settings › Machines**, and check **Settings › Runtimes**.
- **Remove the background service**: Run `~/.local/bin/tavren uninstall-service`. Stop any process using the data directory before backing up or restoring data.

## Documentation

- [Installation & persistent deployment](INSTALL.md)
- [Running Tavren & connecting machines](docs/workbench/run.md)
- [Captain, Requirements & Tasks UI](docs/workbench/ui.md)
- [Project Knowledge & Dreaming](docs/workbench/knowledge.md)
- [Runner collaboration & delivery](docs/workbench/runner.md)
- [GitHub & CI integrations](docs/workbench/integrations.md)
- [Offline backup & restore](docs/workbench/backup.md)
- [Development guide](docs/development.md)

## License & Acknowledgements

Tavren is released under the [MIT License](LICENSE).

Tavren builds upon the open-source host and client foundation originally created by the [Eta](https://github.com/0xfe-project/eta) contributors. Bundled third-party components remain subject to their respective licenses; see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
