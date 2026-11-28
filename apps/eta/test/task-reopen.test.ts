import type { ScriptedTurn } from "@botiverse/oar/testing";
import type { BoardTaskDetail, TaskResults } from "@eta/client-contracts";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readFile, rmdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createRuntimeRegistry } from "@botiverse/oar";
import { scriptedRuntime } from "@botiverse/oar/testing";
import { createOarRuntimes } from "@eta/runtime-oar";
import { describe, expect, it } from "vitest";
import { until } from "./support/client";
import { tempDir } from "./support/host";
import { world } from "./support/world";

function git(cwd: string, ...args: string[]): string {
  return execFileSync(
    "git",
    ["-c", "user.email=test@example.com", "-c", "user.name=test", ...args],
    {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    },
  ).trim();
}

function runtimes(
  turns: ScriptedTurn[],
  before?: (turn: ScriptedTurn) => void,
) {
  return createOarRuntimes({
    registry: createRuntimeRegistry([
      scriptedRuntime({
        id: "codex",
        turn: async (turn) => {
          turns.push(turn);
          before?.(turn);
          const server = turn.options.mcpServers?.find(
            (entry) => entry.name === "eta",
          );
          if (server === undefined || !("url" in server))
            throw new Error("no Eta MCP service");
          const reply = await fetch(server.url, {
            method: "POST",
            headers: {
              ...server.headers,
              "content-type": "application/json",
              accept: "application/json, text/event-stream",
            },
            body: JSON.stringify({
              jsonrpc: "2.0",
              id: 1,
              method: "tools/call",
              params: {
                name: "finish_task",
                arguments: { summary: "Ready for review" },
              },
            }),
          });
          expect(await reply.json()).toMatchObject({ result: {} });
          turn.say("Done");
        },
      }),
    ]),
  });
}

async function delivered() {
  const dataDir = await tempDir("eta-reopen-data-");
  const repo = await tempDir("eta-reopen-repo-");
  git(repo, "init", "-q", "-b", "main");
  await writeFile(join(repo, "baseline.txt"), "Old code\n");
  git(repo, "add", ".");
  git(repo, "commit", "-qm", "old main");
  const oldMain = git(repo, "rev-parse", "HEAD");
  const started: ScriptedTurn[] = [];
  const w = await world({
    dataDir,
    captain: false,
    runtimes: runtimes(started, (turn) => {
      if (started.length === 1)
        git(
          turn.options.cwd!,
          "commit",
          "-qm",
          "delivered work",
          "--allow-empty",
        );
    }),
  });
  const codex = await w.agent("Codex", { runtime: "codex" });
  const project = await w.project({ path: repo });
  const group = await w.group(project.id, [codex.id]);
  const {
    tasks: [task],
  } = (await w.client.call("tasks", "create", {
    conversationId: group.id,
    workspace: "worktree",
    tasks: [{ title: "Release results", assignee: codex.id }],
  })) as { tasks: [BoardTaskDetail] };
  const details = () => w.host.product.board.detail(task.id)!;
  await until(() => details().runs[0]?.status === "completed");
  const first = details().runs[0]!;
  const path = details().workspace.path!;
  const oldBranch = details().workspace.branch!;
  const oldDelivery = git(path, "rev-parse", "HEAD");
  expect(first.commitSha).toBe(oldDelivery);
  expect(oldDelivery).not.toBe(oldMain);
  const metaPath = join(dataDir, "sessions", first.sessionId!, "meta.json");
  const meta = JSON.parse(await readFile(metaPath, "utf8")) as {
    runtimeSession: string;
  };
  expect(meta.runtimeSession).toBeTruthy();
  await writeFile(join(repo, "baseline.txt"), "Changed upstream code\n");
  git(repo, "commit", "-qam", "new main");
  const current = git(repo, "rev-parse", "HEAD");
  return {
    w,
    dataDir,
    repo,
    task,
    path,
    oldMain,
    oldBranch,
    oldDelivery,
    current,
    meta,
    metaPath,
    first,
    details,
    started,
  };
}

describe("reopening delivered Codex work", () => {
  it("recreates the archived task's released worktree on current HEAD and resumes the same thread", async () => {
    const r = await delivered();
    await r.w.client.call("tasks", "update", {
      taskId: r.task.id,
      status: "done",
    });
    await until(() => !existsSync(r.path));
    await r.w.client.call("tasks", "archive", { taskId: r.task.id });
    expect(r.details().archivedAt).not.toBeNull();
    const input = "Check the updated regression report.";
    const request = { taskId: r.task.id, baseSha: r.current, input };
    const reopened = (await r.w.client.call(
      "tasks",
      "reopen",
      request,
    )) as TaskResults["reopen"];
    await until(() => r.details().runs[1]?.status === "completed");
    const task = r.details();
    const continued = task.runs[1]!;
    expect(task.id).toBe(r.task.id);
    expect(task.archivedAt).toBeNull();
    expect(task.runs[0]).toEqual(r.first);
    expect(continued).toMatchObject({
      id: reopened.run.id,
      continuesRunId: r.first.id,
      sessionId: r.first.sessionId,
      workspace: r.first.workspace,
      commitSha: r.current,
    });
    expect(task.workspace).toMatchObject({
      path: r.path,
      base: r.current,
      branch: expect.stringMatching(/^eta\/task-\d+-reopen-/u),
    });
    expect(git(r.path, "rev-parse", "HEAD")).toBe(r.current);
    expect(git(r.repo, "rev-parse", r.oldBranch)).toBe(r.oldDelivery);
    expect(await readFile(join(r.path, "baseline.txt"), "utf8")).toBe(
      "Changed upstream code\n",
    );
    expect(
      (
        JSON.parse(await readFile(r.metaPath, "utf8")) as {
          runtimeSession: string;
        }
      ).runtimeSession,
    ).toBe(r.meta.runtimeSession);
    expect(r.started[1]?.input).toContain(r.current);
    expect(r.started[1]?.input).toContain(input);
    expect(
      (
        (await r.w.client.call(
          "tasks",
          "reopen",
          request,
        )) as TaskResults["reopen"]
      ).run.id,
    ).toBe(reopened.run.id);
    await r.w.client.call("tasks", "resume", {
      taskId: r.task.id,
      input: "Follow up again.",
    });
    await until(() => r.details().runs[2]?.status === "completed");
    expect(r.details().runs[2]?.workspace).toBe(r.first.workspace);
  });

  it("rejects dirty work, stale bases and a missing native thread binding without preparing a branch", async () => {
    const r = await delivered();
    const pending = join(r.path, "uncommitted.txt");
    await writeFile(pending, "Keep my notes");
    await r.w.client.call("tasks", "update", {
      taskId: r.task.id,
      status: "done",
    });
    await expect(
      r.w.client.call("tasks", "reopen", {
        taskId: r.task.id,
        baseSha: r.oldMain,
      }),
    ).rejects.toThrow(/not the project's current HEAD/);
    await expect(
      r.w.client.call("tasks", "reopen", {
        taskId: r.task.id,
        baseSha: r.current,
      }),
    ).rejects.toThrow(/uncommitted changes/);
    expect(await readFile(pending, "utf8")).toBe("Keep my notes");
    expect(r.details().runs).toEqual([r.first]);
    expect(r.w.host.product.board.reopenPending(r.task.id)).toBeUndefined();
    expect(git(r.path, "branch", "--show-current")).toBe(r.oldBranch);
    await writeFile(
      r.metaPath,
      JSON.stringify({ ...r.meta, runtimeSession: undefined }),
    );
    await expect(
      r.w.client.call("tasks", "reopen", {
        taskId: r.task.id,
        baseSha: r.current,
      }),
    ).rejects.toThrow(/native thread binding is unavailable/);
    expect(git(r.repo, "branch", "--list", "eta/task-*-reopen-*")).toBe("");
  });

  it("reuses a prepared Git branch after Host restart and refuses a replaced worktree", async () => {
    const r = await delivered();
    await r.w.client.call("tasks", "update", {
      taskId: r.task.id,
      status: "done",
    });
    await until(() => !existsSync(r.path));
    await mkdir(r.path);
    const input = "Resume after restarting Eta.";
    const request = { taskId: r.task.id, baseSha: r.current, input };
    await expect(r.w.client.call("tasks", "reopen", request)).rejects.toThrow(
      /different checkout/,
    );
    expect(r.w.host.product.board.reopenPending(r.task.id)).toBeUndefined();
    await rmdir(r.path);
    const branch = `${r.oldBranch}-reopen-${crypto.randomUUID()}`;
    // Match the interruption point after successful Git preparation and before the queued Run.
    r.w.host.product.board.reserveReopen({
      ...request,
      previousRunId: r.first.id,
      previousBranch: r.oldBranch,
      previousSha: r.oldDelivery,
      branch,
    });
    git(r.repo, "worktree", "add", "-b", branch, r.path, r.current);
    git(
      r.repo,
      "commit",
      "--allow-empty",
      "-qm",
      "main advanced after approval",
    );
    r.w.client.close();
    await r.w.host.close();
    const resumed: ScriptedTurn[] = [];
    const restarted = await world({
      dataDir: r.dataDir,
      captain: false,
      runtimes: runtimes(resumed),
    });
    expect(restarted.host.product.board.detail(r.task.id)?.status).toBe("done");
    expect(restarted.host.product.board.detail(r.task.id)?.runs).toEqual([
      r.first,
    ]);
    await expect(
      restarted.client.call("tasks", "reopen", {
        ...request,
        input: "Different request",
      }),
    ).rejects.toThrow(/original base SHA and input/);
    const result = (await restarted.client.call(
      "tasks",
      "reopen",
      request,
    )) as TaskResults["reopen"];
    await until(
      () =>
        restarted.host.product.board.detail(r.task.id)?.runs[1]?.status ===
        "completed",
    );
    expect(result.task.workspace.branch).toBe(branch);
    expect(git(r.path, "rev-parse", "HEAD")).toBe(r.current);
    expect(resumed[0]?.options.resume).toBe(r.meta.runtimeSession);
    expect(git(r.repo, "rev-parse", r.oldBranch)).toBe(r.oldDelivery);
    expect(
      restarted.host.product.board.reopenPending(r.task.id),
    ).toBeUndefined();
  });

  it("switches an existing clean task-owned worktree without moving the old branch", async () => {
    const r = await delivered();
    await r.w.client.call("tasks", "update", {
      taskId: r.task.id,
      status: "done",
    });
    await until(() => !existsSync(r.path));
    git(r.repo, "worktree", "add", r.path, r.oldBranch);
    const complete = (await r.w.client.call("tasks", "reopen", {
      taskId: r.task.id,
      baseSha: r.current,
    })) as TaskResults["reopen"];
    await until(() => r.details().runs[1]?.status === "completed");
    expect(git(r.path, "branch", "--show-current")).toBe(
      complete.task.workspace.branch,
    );
    expect(git(r.path, "rev-parse", "HEAD")).toBe(r.current);
    expect(git(r.repo, "rev-parse", r.oldBranch)).toBe(r.oldDelivery);
    expect(r.details().runs[1]?.sessionId).toBe(r.first.sessionId);
  });
});
