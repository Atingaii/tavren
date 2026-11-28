import type { Runtime } from "@botiverse/oar";
import type { AgentView, CaptainIdentityView } from "@eta/client-contracts";
import { createRuntimeRegistry } from "@botiverse/oar";
import { scriptedRuntime } from "@botiverse/oar/testing";
import { createOarRuntimes } from "@eta/runtime-oar";
import { expect, it } from "vitest";
import { until } from "./support/client";
import { remoteWorld } from "./support/remote";

function codex(answer: string, directories: string[]): Runtime {
  return {
    ...scriptedRuntime({
      id: "codex",
      turn: (turn) => {
        directories.push(turn.options.cwd);
        turn.say(answer);
      },
    }),
    listModels: async () => ({
      kind: "ok",
      models: [{ id: "codex-model", default: true }],
    }),
    authStatus: async () => ({ kind: "logged_in", source: "test profile" }),
  };
}

it("keeps native Captain on the host while delegating to a remote native worker", async () => {
  const primaryRuns: string[] = [];
  const remoteRuns: string[] = [];
  const w = await remoteWorld(
    {
      captain: true,
      runtimes: createOarRuntimes({
        registry: createRuntimeRegistry([
          codex("Ready to coordinate.", primaryRuns),
        ]),
      }),
    },
    {
      node: {
        runtimes: createOarRuntimes({
          registry: createRuntimeRegistry([
            codex("Remote worker replied.", remoteRuns),
          ]),
        }),
      },
    },
  );
  const { identity } = (await w.client.call("captain", "setRuntime", {
    runtime: "codex",
  })) as { identity: CaptainIdentityView };
  const remoteWorker = () =>
    w.client
      .section<AgentView[]>("agents", "list")
      ?.find(
        (agent) =>
          agent.machineId === w.daemon.machineId && agent.runtime === "codex",
      );
  await until(() => remoteWorker() !== undefined);
  const worker = remoteWorker()!;
  const group = await w.group(w.remoteProject.id, [worker.id]);
  await w.watch(group.id);

  const assigned = (await w.client.call("captain", "assign", {
    conversationId: group.id,
    agentIds: [worker.id],
    text: "Check the project status.",
  })) as { replyIds: string[] };
  expect(await w.settled(group.id, assigned.replyIds[0]!)).toMatchObject({
    text: "Remote worker replied.",
    status: "done",
  });

  const mentioned = await w.send(group.id, "@Captain coordinate the work", {
    mentions: [identity.agentId],
  });
  const blocked = await w.settled(group.id, mentioned.replies[0]!.id);
  expect(blocked).toMatchObject({
    status: "failed",
    data: { code: "unavailable" },
  });
  expect(blocked.text).toContain("Open the Captain conversation");
  expect(primaryRuns).toEqual([]);
  expect(remoteRuns).toEqual([w.dir]);

  const direct = identity.conversationId!;
  await w.watch(direct);
  const sent = await w.send(direct, "Coordinate work for the remote project.");
  expect(await w.settled(direct, sent.replies[0]!.id)).toMatchObject({
    text: "Ready to coordinate.",
    status: "done",
  });
  expect(primaryRuns).toEqual([identity.home]);
  expect(remoteRuns).toEqual([w.dir]);
});
