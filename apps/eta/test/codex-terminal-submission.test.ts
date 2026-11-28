import type { BoardTaskDetail, BoardTaskStatus } from "@eta/client-contracts";
import { createRuntimeRegistry } from "@botiverse/oar";
import { scriptedRuntime } from "@botiverse/oar/testing";
import { createOarRuntimes } from "@eta/runtime-oar";
import { describe, expect, it } from "vitest";
import { until } from "./support/client";
import { tempDir } from "./support/host";
import { world } from "./support/world";

const SUMMARY = "Synthetic result and evidence to review";

describe("local Codex terminal submissions", () => {
  const cases: { outcome: string; taskStatus: BoardTaskStatus }[] = [
    { outcome: "in_review", taskStatus: "in_review" },
    { outcome: "fenced JSON", taskStatus: "in_review" },
    { outcome: "blocked", taskStatus: "blocked" },
    { outcome: "wrong nonce", taskStatus: "in_progress" },
    { outcome: "extra text", taskStatus: "in_progress" },
    { outcome: "done", taskStatus: "in_progress" },
    { outcome: "failed turn", taskStatus: "in_progress" },
  ];

  it.each(cases)(
    "admits only an explicit report from the current completed turn ($outcome)",
    async ({ outcome, taskStatus }) => {
      let count = 0;
      const runtimes = createOarRuntimes({
        registry: createRuntimeRegistry([
          scriptedRuntime({
            id: "codex",
            turn(turn) {
              count += 1;
              const nonce = /"keeltrail_submission":"([\da-f-]+)"/u.exec(
                turn.input,
              )?.[1];
              if (nonce === undefined) {
                turn.say("An ordinary assistant reply");
                return;
              }
              const report = JSON.stringify({
                keeltrail_submission:
                  outcome === "wrong nonce" ? "old-run-token" : nonce,
                status:
                  outcome === "blocked" || outcome === "done"
                    ? outcome
                    : "in_review",
                summary: SUMMARY,
              });
              const reply =
                outcome === "fenced JSON"
                  ? `\`\`\`json\r\n${report}\r\n\`\`\``
                  : outcome === "extra text"
                    ? `Try ${report}`
                    : report;
              turn.say(reply);
              if (outcome === "failed turn")
                throw new Error("runtime failed after text");
            },
          }),
        ]),
      });
      const w = await world({ captain: false, runtimes });
      const codex = await w.agent("Codex", { runtime: "codex" });
      const project = await w.project({ path: await tempDir() });
      const conversation = await w.group(project.id, [codex.id]);
      const { tasks } = (await w.client.call("tasks", "create", {
        conversationId: conversation.id,
        workspace: "local",
        tasks: [{ title: "Synthetic task", assignee: codex.id }],
      })) as { tasks: BoardTaskDetail[] };
      const taskId = tasks[0]!.id;
      const detail = () => w.host.product.board.detail(taskId)!;
      const admitted = taskStatus !== "in_progress";
      await until(() => detail().runs[0]?.finishedAt != null);

      const run = detail().runs[0]!;
      expect(count).toBe(2);
      expect(run.status).toBe(admitted ? "completed" : "failed");
      expect(detail().status).toBe(taskStatus);
      const submissions = w.host.product.board
        .activity(taskId)
        .filter(({ data }) => data.submissionSource === "codex_terminal");
      if (admitted) {
        expect(submissions).toEqual([
          expect.objectContaining({
            kind: "comment",
            body: SUMMARY,
            actor: { kind: "agent", agentId: codex.id },
            runId: run.id,
            data: {
              submissionSource: "codex_terminal",
              sessionId: run.sessionId,
              disposition: taskStatus,
            },
          }),
        ]);
      } else {
        expect(submissions).toEqual([]);
      }
    },
  );
});
