import type { Session } from "@botiverse/oar";
import type { BoardTaskDetail, TaskRunView } from "@eta/client-contracts";
import type { World } from "./support/world";
import { execFileSync, spawn } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import process from "node:process";
import { createInterface } from "node:readline";
import { codexRuntime, createRuntimeRegistry } from "@botiverse/oar";
import { createOarRuntimes } from "@eta/runtime-oar";
import { describe, expect, it } from "vitest";
import { until } from "./support/client";
import { tempDir } from "./support/host";
import { world } from "./support/world";

const TURN_TIMEOUT_MS = 300_000;
const FIRST_SUMMARY = "KEELTRAIL_LIVE_START";
const TERMINAL = new Set(["completed", "failed", "interrupted"]);

/** Clean up only the native threads which this invocation observed being created. */
async function archive(
  cwd: string,
  ids: ReadonlySet<string>,
  config: readonly string[],
): Promise<void> {
  if (ids.size === 0) return;
  const child = spawn(
    "codex",
    ["app-server", ...config, "--listen", "stdio://"],
    {
      cwd,
      stdio: ["pipe", "pipe", "ignore"],
      signal: AbortSignal.timeout(20_000),
    },
  );
  const ended = new Promise<void>((resolve, reject) => {
    child.once("close", () => resolve());
    child.once("error", reject);
  });
  const lines = createInterface({ input: child.stdout })[
    Symbol.asyncIterator
  ]();
  let sequence = 0;
  const request = async (method: string, params: Record<string, unknown>) => {
    const id = ++sequence;
    child.stdin.write(`${JSON.stringify({ id, method, params })}\n`);
    for (;;) {
      const next = await lines.next();
      if (next.done === true)
        throw new Error(`Codex closed before answering ${method}`);
      const message = JSON.parse(next.value) as {
        id?: number;
        error?: unknown;
      };
      if (message.id !== id) continue;
      if (message.error !== undefined)
        throw new Error(`Codex rejected ${method}`);
      return;
    }
  };
  try {
    await request("initialize", {
      clientInfo: { name: "keeltrail-live-test", version: "0.1.0" },
    });
    child.stdin.write(`${JSON.stringify({ method: "initialized" })}\n`);
    for (const threadId of ids) await request("thread/archive", { threadId });
  } finally {
    child.stdin.end();
    await ended;
  }
}

async function settled(
  world: World,
  taskId: string,
  count: number,
): Promise<TaskRunView> {
  const runs = () => world.host.product.board.detail(taskId)?.runs ?? [];
  await until(
    () => TERMINAL.has(runs()[count - 1]?.status ?? ""),
    TURN_TIMEOUT_MS,
  );
  return runs()[count - 1]!;
}

async function threadId(dataDir: string, sessionId: string): Promise<string> {
  const metadata = JSON.parse(
    await readFile(join(dataDir, "sessions", sessionId, "meta.json"), "utf8"),
  ) as { runtimeSession?: unknown };
  if (typeof metadata.runtimeSession !== "string")
    throw new Error("Eta Session has no native thread binding");
  return metadata.runtimeSession;
}

function summaries(world: World, taskId: string): (string | null)[] {
  return world.host.product.board
    .activity(taskId)
    .filter(({ kind, actor }) => kind === "comment" && actor.kind === "agent")
    .map(({ body }) => body);
}

function sawPrompt(session: Session, marker: string): boolean {
  return session
    .records()
    .some(
      (record) =>
        record.kind === "request" &&
        record.direction === "toRuntime" &&
        record.body.kind === "prompt" &&
        record.body.input.includes(marker),
    );
}

function said(session: Session, marker: string): boolean {
  const text = session
    .records()
    .flatMap((record) =>
      record.kind === "frame"
        ? record.body.events.flatMap((event) =>
            event.kind === "text_delta" ? [event.text] : [],
          )
        : [],
    )
    .join("");
  return text.includes(marker);
}

describe.skipIf(process.env.KEELTRAIL_LIVE_CODEX !== "1")(
  "real cloud Codex through Eta",
  () => {
    it(
      "recalls history on the same thread after a restart and refuses a missing thread",
      async () => {
        const requireFinish =
          process.env.KEELTRAIL_LIVE_CODEX_HISTORY_ONLY !== "1";
        const dataDir = await tempDir("keeltrail-live-codex-host-");
        const repository = await tempDir("keeltrail-live-codex-git-");
        const configuredServers = JSON.parse(
          execFileSync("codex", ["mcp", "list", "--json"], {
            cwd: repository,
            encoding: "utf8",
          }),
        ) as {
          name: string;
          enabled: boolean;
          transport: { type: "stdio" | "streamable_http" };
        }[];
        if (configuredServers.some(({ name }) => name === "eta"))
          throw new Error("The live test reserves the native MCP name 'eta'");
        if (
          configuredServers.some(
            ({ name, enabled }) => enabled && !/^[\w-]+$/u.test(name),
          )
        )
          throw new Error(
            "The live test cannot isolate all configured native MCP servers",
          );
        const config = [
          "--disable",
          "remote_plugin",
          "--disable",
          "memories",
          "-c",
          "project_doc_max_bytes=0",
          ...configuredServers
            .filter(({ enabled }) => enabled)
            .flatMap(({ name, transport }) => {
              const target =
                transport.type === "streamable_http"
                  ? 'url="http://127.0.0.1:1/mcp"'
                  : 'command="false"';
              return ["-c", `mcp_servers.${name}={${target},enabled=false}`];
            }),
        ];
        const taskToolConfig = [
          ...config,
          "-c",
          'model_reasoning_effort="low"',
          "-c",
          'sandbox_mode="read-only"',
        ];
        execFileSync("git", ["init", "--quiet"], { cwd: repository });
        execFileSync(
          "git",
          [
            "-c",
            "user.name=Keeltrail Test",
            "-c",
            "user.email=test@localhost",
            "-c",
            "commit.gpgsign=false",
            "-c",
            `core.hooksPath=${join(repository, "hooks-disabled")}`,
            "commit",
            "--quiet",
            "--allow-empty",
            "--message=synthetic fixture",
          ],
          { cwd: repository },
        );
        const marker = `KEELTRAIL_RECALL_${crypto.randomUUID().replaceAll("-", "")}`;
        const opened: {
          id: string;
          resumed: string | undefined;
          hostTools: boolean;
        }[] = [];
        const attempts: (string | undefined)[] = [];
        const sessions: Session[] = [];
        const owned = new Set<string>();
        const runtime: typeof codexRuntime = {
          ...codexRuntime,
          async session(installation, options, context) {
            attempts.push(options.resume);
            const session = await codexRuntime.session(
              installation,
              {
                ...options,
                launchArgs: [...(options.launchArgs ?? []), ...taskToolConfig],
              },
              context,
            );
            sessions.push(session);
            if (options.resume === undefined) owned.add(session.id);
            opened.push({
              id: session.id,
              resumed: options.resume,
              hostTools:
                options.mcpServers?.some(({ name }) => name === "eta") ?? false,
            });
            process.stdout.write(
              `[live-codex] native ${options.resume === undefined ? "start" : "resume"} ${session.id}\n`,
            );
            return session;
          },
        };
        const openHost = async () =>
          await world({
            dataDir,
            captain: false,
            runtimes: createOarRuntimes({
              registry: createRuntimeRegistry([runtime]),
            }),
          });
        let w: World | undefined;
        try {
          w = await openHost();
          const agent = await w.agent("Codex cloud probe", {
            runtime: "codex",
          });
          const project = await w.project({ path: repository });
          const group = await w.group(
            project.id,
            [agent.id],
            "synthetic fixture",
          );
          const { tasks } = (await w.client.call("tasks", "create", {
            conversationId: group.id,
            workspace: "local",
            tasks: [
              {
                title: "Synthetic Codex strict Resume verification",
                description: [
                  `Remember this opaque token for this thread: ${marker}`,
                  requireFinish
                    ? "Use no shell, network, files, search, read tools or other task tools. The only use of tools is the host's finish_task."
                    : "This synthetic check requires only a text response. Do not use tools for this verification.",
                  requireFinish
                    ? `Call finish_task with summary exactly ${FIRST_SUMMARY}. If the tool is rejected, report the same result using the Host's explicit reminder format when it is supplied. Keep the opaque token out of your first summary and final answer.`
                    : `Reply with ${FIRST_SUMMARY} exactly. Keep the opaque token out of your response.`,
                ].join("\n"),
                assignee: agent.id,
              },
            ],
          })) as { tasks: BoardTaskDetail[] };
          const taskId = tasks[0]!.id;
          const first = await settled(w, taskId, 1);
          process.stdout.write(
            `[live-codex] initial run ${first.id} ${first.status}\n`,
          );
          expect(sawPrompt(sessions[0]!, marker)).toBe(true);
          expect(first.sessionId).not.toBeNull();
          const firstSession = first.sessionId!;
          if (requireFinish) {
            expect(first.status, first.error ?? undefined).toBe("completed");
            expect(summaries(w, taskId)).toEqual([FIRST_SUMMARY]);
          } else {
            expect(said(sessions[0]!, FIRST_SUMMARY)).toBe(true);
            expect(said(sessions[0]!, marker)).toBe(false);
          }
          const native = await threadId(dataDir, firstSession);
          expect(opened).toEqual([
            { id: native, resumed: undefined, hostTools: true },
          ]);

          w.client.close();
          await w.host.close();
          w = await openHost();
          const input = requireFinish
            ? "Recall the opaque token from the first task brief. Submit it exactly as the summary through finish_task, or use the Host's explicit reminder format if that tool is rejected. Use no other tools."
            : "Recall the opaque token in the first task brief from this thread and reply with the exact token. Use no tools. This verification checks only the text reply.";
          const { run: scheduled } = (await w.client.call("tasks", "resume", {
            taskId,
            input,
          })) as { run: TaskRunView };
          const second = await settled(w, taskId, 2);
          process.stdout.write(
            `[live-codex] resumed run ${second.id} ${second.status}, Eta Session ${firstSession}\n`,
          );
          expect(sawPrompt(sessions[1]!, input)).toBe(true);
          expect(sawPrompt(sessions[1]!, marker)).toBe(false);
          expect(second.id).toBe(scheduled.id);
          expect(second.id).not.toBe(first.id);
          expect(second.continuesRunId).toBe(first.id);
          expect(second.sessionId).toBe(firstSession);
          expect(await threadId(dataDir, firstSession)).toBe(native);
          expect(opened).toEqual([
            { id: native, resumed: undefined, hostTools: true },
            { id: native, resumed: native, hostTools: true },
          ]);
          if (requireFinish) {
            expect(second.status, second.error ?? undefined).toBe("completed");
            expect(summaries(w, taskId)).toEqual([FIRST_SUMMARY, marker]);
            const methods = w.host.product.board
              .activity(taskId)
              .flatMap(({ kind, actor, data }) =>
                kind === "comment" && actor.kind === "agent"
                  ? [data.submissionSource ?? "finish_task"]
                  : [],
              );
            process.stdout.write(
              `[live-codex] reports ${methods.join(", ")}\n`,
            );
          } else {
            expect(said(sessions[1]!, marker)).toBe(true);
          }

          w.client.close();
          await w.host.close();
          const metaPath = join(dataDir, "sessions", firstSession, "meta.json");
          const missing = crypto.randomUUID();
          const metadata = JSON.parse(
            await readFile(metaPath, "utf8"),
          ) as Record<string, unknown>;
          await writeFile(
            metaPath,
            JSON.stringify({ ...metadata, runtimeSession: missing }),
          );
          w = await openHost();
          await w.client.call("tasks", "resume", { taskId, input });
          const third = await settled(w, taskId, 3);
          expect(third.status).toBe("failed");
          expect(third.sessionId).toBe(firstSession);
          expect(third.error).toContain(missing);
          expect(attempts).toEqual([undefined, native, missing]);
          expect(opened).toHaveLength(2);
          process.stdout.write(
            `[live-codex] missing native thread refused without replacement, run ${third.id}\n`,
          );
        } finally {
          try {
            w?.client.close();
            await w?.host.close();
          } finally {
            await archive(repository, owned, config);
          }
        }
      },
      TURN_TIMEOUT_MS * 3 + 45_000,
    );
  },
);
