import type { FailedTurn, Runtime } from "@botiverse/oar";
import type { World } from "./support/world";
import { createRuntimeRegistry, RuntimeFailureError } from "@botiverse/oar";
import { scriptedRuntime } from "@botiverse/oar/testing";
import { createOarRuntimes } from "@eta/runtime-oar";
import { describe, expect, it, vi } from "vitest";
import { until } from "./support/client";
import { tempDir } from "./support/host";
import { world } from "./support/world";

const quota: FailedTurn = {
  kind: "failed",
  failure: "quota",
  reason: "Individual quota reached for this model. Resets in 22m 03s.",
};
const network: FailedTurn = {
  kind: "failed",
  failure: "provider",
  reason: "Connection reset by peer.",
};
const auth: FailedTurn = {
  kind: "failed",
  failure: "auth",
  reason: "Credentials have expired. Sign in on this machine to continue.",
  status: 401,
};
const modelUnavailable: FailedTurn = {
  kind: "failed",
  failure: "model_unavailable",
  reason: "This account no longer has access to the selected model.",
};
const invalidRequest: FailedTurn = {
  kind: "failed",
  failure: "invalid_request",
  reason: "This request configuration is invalid.",
};

function failingAgy(
  failure: FailedTurn,
  opens: (string | undefined)[],
  failAtOpen: boolean | Error = false,
) {
  const runtime = scriptedRuntime({ id: "antigravity", turn: () => undefined });
  const agent: Runtime = {
    ...runtime,
    session: async (installation, options, context) => {
      opens.push(options.resume);
      if (failAtOpen instanceof Error && options.resume !== undefined)
        throw failAtOpen;
      if (failAtOpen === true)
        throw new RuntimeFailureError(failure.failure, failure.reason, {
          ...(failure.status === undefined ? {} : { status: failure.status }),
        });
      const session = await runtime.session(installation, options, context);
      return {
        ...session,
        events: (listener, eventOptions) =>
          session.events(
            (event) =>
              listener(
                event.kind === "turn_ended"
                  ? { ...event, outcome: failure }
                  : event,
              ),
            eventOptions,
          ),
      };
    },
  };
  return createOarRuntimes({ registry: createRuntimeRegistry([agent]) });
}

async function task(w: World, title: string) {
  const agy = await w.agent("Agy", { runtime: "antigravity" });
  const project = await w.project();
  const group = await w.group(project.id, [agy.id]);
  return w.host.product.board.create(
    {
      title,
      conversationId: group.id,
      status: "todo",
      workspace: "local",
    },
    { kind: "agent", agentId: agy.id },
  );
}

const runsOf = (w: World, taskId: string) =>
  w.host.product.board.detail(taskId)!.runs;

describe("native task failures", () => {
  it.each([
    ["ENOENT", "configuration_missing"],
    ["EACCES", "permission"],
  ])(
    "records %s opening a task session without retrying",
    async (code, errorCode) => {
      const w = await world({ routines: { timer: false } });
      vi.spyOn(w.host.product.engine, "openRunSession").mockRejectedValueOnce(
        Object.assign(new Error("Could not open the task session"), { code }),
      );
      const made = await task(w, "Review invoices");
      const runs = () => runsOf(w, made.id);
      await until(() => runs()[0]?.status === "failed");
      expect(runs()[0]).toMatchObject({ errorCode, retryable: false });
      w.host.product.captainSupervisor.tick();
      expect(runs()).toHaveLength(1);
    },
  );

  it.each([
    [auth, "auth", true],
    [auth, "auth", false],
    [modelUnavailable, "model_not_found", false],
    [invalidRequest, "invalid_request", false],
  ] as const)(
    "stops a permanent failure and preserves its reason",
    async (failure, code, failAtOpen) => {
      const opens: (string | undefined)[] = [];
      const w = await world({
        runtimes: failingAgy(failure, opens, failAtOpen),
        routines: { timer: false },
      });
      const made = await task(w, `Permanent native failure (${code})`);
      const current = () => runsOf(w, made.id);
      await until(() => current()[0]?.status === "failed");
      expect(current()[0]).toMatchObject({
        errorCode: code,
        retryable: false,
        error: expect.stringContaining(failure.reason),
      });
      w.host.product.captainSupervisor.tick();
      w.host.product.captainSupervisor.tick();
      expect(current()).toHaveLength(1);
      expect(opens).toEqual([undefined]);
    },
  );

  it("leaves quota failures stopped across restart until the user continues the same session", async () => {
    const opens: (string | undefined)[] = [];
    const options = {
      dataDir: await tempDir(),
      runtimes: failingAgy(quota, opens),
      routines: { timer: false },
    };
    const first = await world(options);
    const made = await task(first, "Quota-limited Agy task");
    const current = () => runsOf(first, made.id);
    await until(() => current()[0]?.status === "failed");
    expect(current()[0]).toMatchObject({
      errorCode: "quota",
      retryable: false,
      error: expect.stringContaining(quota.reason),
    });
    first.host.product.captainSupervisor.tick();
    expect(current()).toHaveLength(1);
    expect(first.host.product.captain.store.retryState(made.id)).toMatchObject({
      attempts: 1,
    });
    const firstRun = current()[0]!;
    first.client.close();
    await first.host.close();

    const restarted = await world(options);
    const after = () => runsOf(restarted, made.id);
    restarted.host.product.captainSupervisor.tick();
    expect(after()).toHaveLength(1);
    expect(opens).toEqual([undefined]);

    restarted.host.product.board.comment(
      made.id,
      "Quota is available again. Please continue.",
      {
        kind: "user",
        agentId: null,
      },
    );
    await until(() => after()[1]?.status === "failed");
    expect(after()[1]).toMatchObject({
      sessionId: firstRun.sessionId,
      continuesRunId: firstRun.id,
      errorCode: "quota",
      retryable: false,
    });
    expect(opens[1]).toBeTruthy();
    expect(after()).toHaveLength(2);
  });

  it("keeps the Agy thread when resuming times out before the prompt", async () => {
    const opens: (string | undefined)[] = [];
    const message = "ACP request session/resume timed out after 30000ms";
    const options = {
      dataDir: await tempDir(),
      runtimes: failingAgy(quota, opens, new Error(message)),
      routines: { timer: false },
    };
    const first = await world(options);
    const made = await task(first, "Resume Agy after the quota resets");
    await until(() => runsOf(first, made.id)[0]?.status === "failed");
    const original = runsOf(first, made.id)[0]!;
    first.client.close();
    await first.host.close();

    const restarted = await world(options);
    const runs = () => runsOf(restarted, made.id);
    restarted.host.product.board.comment(made.id, "Continue the review.", {
      kind: "user",
      agentId: null,
    });
    await until(() => runs()[1]?.status === "failed");
    expect(runs()[1]).toMatchObject({
      sessionId: original.sessionId,
      continuesRunId: original.id,
      errorCode: "network",
      retryable: true,
      error: message,
    });
    // A prior Host recorded the same ACP error as plain text.
    restarted.host.db
      .query(
        "UPDATE task_run SET error_code = NULL, retryable = NULL WHERE id = ?",
      )
      .run(runs()[1]!.id);
    restarted.host.product.captainSupervisor.tick();
    await until(() => runs()[2]?.status === "failed");
    expect(runs()[2]).toMatchObject({
      sessionId: original.sessionId,
      continuesRunId: runs()[1]!.id,
      errorCode: "network",
    });
    expect(opens[1]).toBeTruthy();
    expect(opens).toEqual([undefined, opens[1], opens[1]]);
  });

  it.each([
    [network, "network"],
    [
      {
        kind: "failed",
        failure: "rate_limited",
        reason: "Short request rate limit.",
        status: 429,
      },
      "rate_limit",
    ],
    [
      {
        kind: "failed",
        failure: "overloaded",
        reason: "Server overloaded.",
        status: 503,
      },
      "server_error",
    ],
  ] as const)(
    "retries a temporary failure without replacing the native session",
    async (failure, code) => {
      const opens: (string | undefined)[] = [];
      const w = await world({
        runtimes: failingAgy(failure, opens),
        routines: { timer: false },
      });
      const made = await task(w, `Temporary native failure (${code})`);
      const current = () => runsOf(w, made.id);
      await until(() => current()[0]?.status === "failed");
      expect(current()[0]).toMatchObject({
        errorCode: code,
        retryable: true,
      });
      w.host.product.captainSupervisor.tick();
      await until(() => current()[1]?.status === "failed");
      expect(current()[1]).toMatchObject({
        sessionId: current()[0]!.sessionId,
        continuesRunId: current()[0]!.id,
      });
      expect(opens).toEqual([undefined]);
    },
  );

  it.each([quota, auth, modelUnavailable, invalidRequest])(
    "does not retry a legacy unclassified failure after restart",
    async (failure) => {
      const opens: (string | undefined)[] = [];
      const options = {
        dataDir: await tempDir(),
        runtimes: failingAgy(failure, opens),
        routines: { timer: false },
      };
      const first = await world({ ...options, captain: false });
      const made = await task(
        first,
        `Legacy native failure (${failure.failure})`,
      );
      await until(() => runsOf(first, made.id)[0]?.status === "failed");
      const oldError =
        failure.failure === "model_unavailable"
          ? `The model ${failure.reason} is no longer available. Choose another one in the agent's settings.`
          : `${failure.failure}: ${failure.reason}`;
      first.host.db
        .query(
          "UPDATE task_run SET error = ?, error_code = NULL, retryable = NULL WHERE task_id = ?",
        )
        .run(oldError, made.id);
      first.client.close();
      await first.host.close();

      const restarted = await world(options);
      restarted.host.product.captainSupervisor.tick();
      expect(runsOf(restarted, made.id)).toHaveLength(1);
      expect(opens).toEqual([undefined]);
      expect(
        restarted.host.product.captain.store.retryState(made.id).stoppedAt,
      ).not.toBeNull();
    },
  );
});
