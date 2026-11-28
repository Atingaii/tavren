import { Buffer } from "node:buffer";
import {
  copyFile,
  mkdir,
  readFile,
  realpath,
  unlink,
  writeFile,
} from "node:fs/promises";
import { join } from "node:path";
import process from "node:process";
import { expect, it } from "vitest";
import { applyMigrations, loadMigrations, openDatabase } from "../src/db";
import { RunnerExecutionService, RunnerSocket } from "../src/execution/runner";
import { record } from "../src/execution/runner/socket";
import { until } from "./support/client";
import { tempDir } from "./support/host";

const runnerBinary = process.env.WORKBENCH_RUNNER_TEST_BINARY;

// The daemon and PTYs are real. The short-lived fixture executable supplies no model or account.
it.runIf(runnerBinary !== undefined)(
  "streams native Runner PTYs and recovers the same member threads after restart",
  async () => {
    const root = await realpath(await tempDir("ew-runner-"));
    const owned = {
      bin: join(root, "bin"),
      data: join(root, "data"),
      logs: join(root, "logs"),
      profile: join(root, "profile"),
      workspace: join(root, "repository"),
      home: join(root, "sandbox-profile"),
    };
    await Promise.all(
      Object.values(owned).map((directory) => mkdir(directory)),
    );
    const runnerd = join(owned.bin, "runnerd");
    const runner = join(owned.bin, "runner");
    await copyFile(runnerBinary!, runnerd);
    await copyFile(runnerBinary!, runner);
    const capturedArgs = join(owned.logs, "native-argv");
    const emitTerminalOutput = join(owned.logs, "emit-terminal-output");
    const mockAgent = join(owned.bin, "claude");
    await writeFile(
      mockAgent,
      [
        "#!/bin/sh",
        'if [ "$1" = "--version" ]; then printf "2.1.305 (Claude Code)\\n"; exit 0; fi',
        'printf "%s %s\\n" "$RUNNER_HANDLE" "$*" >> "$WORKBENCH_RUNNER_PROBE_ARGS"',
        'printf "VIEWPORT_READY\\n"',
        'while [ ! -f "$WORKBENCH_RUNNER_PROBE_OUTPUT" ]; do sleep 0.05; done',
        'printf "VIEWPORT_NEW_OUTPUT\\n"',
        'while IFS= read -r message; do printf "%s\\n" "$message"; done',
        "",
      ].join("\n"),
      { mode: 0o755 },
    );

    const socket = join(root, "d");
    const db = openDatabase(join(root, "eta.sqlite"));
    applyMigrations(db, loadMigrations());
    db.run(
      "INSERT INTO task (id, title, created_at, updated_at) VALUES ('native-probe', 'Strict Runner integration', 1, 1)",
    );
    const startDaemon = () =>
      Bun.spawn(
        [
          runnerd,
          "--isolated",
          "--app-data-dir",
          owned.data,
          "--log-dir",
          owned.logs,
          "--home-dir",
          owned.home,
          "--endpoint",
          socket,
          "--mcp-endpoint",
          join(root, "m"),
        ],
        {
          stdin: "ignore",
          stdout: "ignore",
          stderr: "ignore",
          env: { ...process.env, WORKBENCH_RUNNER_SOCKET: socket },
        },
      );
    let daemon = startDaemon();
    const transport = new RunnerSocket(socket, 2000);
    // Seeding the isolated daemon exercises upstream role/crew calls outside Workbench's public API.
    const call = (method: string, args: object) =>
      (transport.call as (method: string, args: object) => Promise<unknown>)(
        method,
        args,
      );
    const workbench = new RunnerExecutionService(db, transport);
    const invocationLines = async () =>
      (await readFile(capturedArgs, "utf8").catch(() => ""))
        .split("\n")
        .filter((line) => /^(?:coder|reviewer) /.test(line));
    const ready = () =>
      until(
        async () =>
          typeof (await call("app_version", {}).catch(() => undefined)) ===
          "string",
      );

    try {
      await ready();
      const cli = Bun.spawnSync([runner, "status", "--json"], {
        env: { ...process.env, WORKBENCH_RUNNER_SOCKET: socket },
      });
      expect(cli.exitCode, cli.stderr.toString()).toBe(0);
      const crewId = String(
        record(await call("crew_create", { input: { name: "Synthetic Crew" } }))
          .id,
      );
      for (const handle of ["coder", "reviewer"]) {
        const role = record(
          await call("role_create", {
            input: {
              handle,
              display_name: handle,
              runtime: "claude-code",
              command: mockAgent,
              env: {
                CLAUDE_CONFIG_DIR: owned.profile,
                WORKBENCH_RUNNER_PROBE_ARGS: capturedArgs,
                WORKBENCH_RUNNER_PROBE_OUTPUT: emitTerminalOutput,
              },
            },
          }),
        );
        await call("slot_create", {
          input: { crew_id: crewId, role_id: role.id, slot_handle: handle },
        });
      }

      const taskId = "native-probe";
      const started = await workbench.start({
        taskId,
        workspace: owned.workspace,
        crewId,
        title: "Integration fixture",
        goal: "Use inert test workers",
      });
      expect(
        started.operations[0],
        started.operations[0]?.error ?? undefined,
      ).toMatchObject({ state: "confirmed" });
      await until(async () => {
        const view = await workbench.inspect(taskId);
        return (
          view?.mission?.members.length === 2 &&
          view.mission.members.every(
            (member) =>
              member.status === "running" && member.nativeThreadId !== null,
          ) &&
          (await invocationLines()).length === 2
        );
      });
      const saved = (await workbench.inspect(taskId))!.binding.members;

      await expect(
        workbench.attachTerminal(taskId, "foreign-session"),
      ).rejects.toThrow(/not a bound member/);
      const terminal = await workbench.attachTerminal(
        taskId,
        saved[0]!.sessionId,
      );
      try {
        expect(terminal.cols).toBeGreaterThan(0);
        expect(terminal.rows).toBeGreaterThan(0);
        expect(Buffer.from(terminal.snapshot, "base64").toString()).toContain(
          "VIEWPORT_READY",
        );
        await writeFile(emitTerminalOutput, "");
        let cursor = 0;
        let output = "";
        await until(() => {
          const delta = terminal.read(cursor);
          cursor = delta.cursor;
          output += Buffer.from(delta.data, "base64").toString();
          return output.includes("VIEWPORT_NEW_OUTPUT");
        });
        expect(terminal.read(cursor)).toEqual({
          cursor,
          data: "",
          reset: false,
          closed: false,
        });
      } finally {
        terminal.close();
      }

      const posted = await workbench.post(taskId, {
        requestId: "probe-post",
        text: "Report fixture results",
        to: ["reviewer"],
      });
      expect(
        posted.operations[0],
        posted.operations[0]?.error ?? undefined,
      ).toMatchObject({ state: "confirmed" });
      expect((await workbench.feed(taskId)).events).toContainEqual(
        expect.objectContaining({
          id: posted.operations[0]!.eventId,
          recipients: ["reviewer"],
          payload: {
            text: "[Workbench request probe-post]\n\nReport fixture results",
          },
        }),
      );

      expect(
        (await workbench.stop(taskId, "probe-stop")).operations[0]?.state,
      ).toBe("confirmed");
      await until(
        async () =>
          (await workbench.inspect(taskId))?.mission?.members.every(
            (member) => member.status !== "running",
          ) === true,
      );
      const transcripts = join(
        owned.profile,
        "projects",
        owned.workspace.replace(/[^a-z\d]/gi, "-"),
      );
      await mkdir(transcripts, { recursive: true });
      await writeFile(
        join(transcripts, `${saved[0]!.nativeThreadId}.jsonl`),
        "{}\n",
      );
      const missing = await workbench.resume(taskId, "probe-reject-missing");
      expect(missing.operations[0]).toMatchObject({
        state: "rejected",
        error: expect.stringMatching(/conversation is unavailable/),
      });
      expect(await invocationLines()).toHaveLength(2);

      const secondTranscript = join(
        transcripts,
        `${saved[1]!.nativeThreadId}.jsonl`,
      );
      await writeFile(secondTranscript, "{}\n");
      const resumed = await workbench.resume(taskId, "probe-resume-exact");
      expect(
        resumed.operations[0],
        resumed.operations[0]?.error ?? undefined,
      ).toMatchObject({ state: "confirmed" });
      expect(resumed.binding.members).toEqual(saved);
      await until(async () => (await invocationLines()).length === 4);
      const reopened = (await invocationLines()).slice(2);
      for (const member of saved) {
        expect(
          reopened.some(
            (args) =>
              args.startsWith(`${member.handle} `) &&
              args.includes(`--resume ${member.nativeThreadId}`),
          ),
        ).toBe(true);
      }

      // Runner stamps the currently active member sessions on a graceful shutdown.
      daemon.kill("SIGTERM");
      expect(await daemon.exited).toBe(0);
      await unlink(secondTranscript);
      daemon = startDaemon();
      await ready();
      const afterRestart = await workbench.resume(
        taskId,
        "probe-restart-missing",
      );
      expect(afterRestart.operations[0]).toMatchObject({
        state: "rejected",
        error: expect.stringMatching(/conversation is unavailable/),
      });
      expect(afterRestart.binding.members).toEqual(saved);
      await Bun.sleep(750);
      expect(await invocationLines()).toHaveLength(4);

      await writeFile(secondTranscript, "{}\n");
      const recovered = await workbench.resume(taskId, "probe-restart-exact");
      expect(recovered.operations[0]).toMatchObject({ state: "confirmed" });
      expect(recovered.binding.members).toEqual(saved);
      await until(async () => (await invocationLines()).length === 6);
      expect(
        (await workbench.stop(taskId, "probe-stop-final")).operations[0]?.state,
      ).toBe("confirmed");
    } finally {
      if (daemon.exitCode === null) daemon.kill("SIGTERM");
      await daemon.exited;
      db.close();
    }
  },
  30_000,
);
