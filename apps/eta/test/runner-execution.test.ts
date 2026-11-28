import type {
  RequirementArgs,
  RequirementResults,
} from "@eta/client-contracts";
import type {
  RunnerExecutionView,
  RunnerTransport,
} from "../src/execution/runner";
import type { RunnerDelivery } from "../src/execution/runner/delivery";
import type { RunnerMethod } from "../src/execution/runner/socket";
import type { RunnerTerminalView } from "../src/execution/runner/terminal";
import { Buffer } from "node:buffer";
import { execFileSync } from "node:child_process";
import { once } from "node:events";
import { realpath, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { applyMigrations, loadMigrations, openDatabase } from "../src/db";
import { RunnerExecutionService, RunnerSocket } from "../src/execution/runner";
import { encodeFrame } from "../src/execution/runner/framing";
import { record } from "../src/execution/runner/socket";
import { until } from "./support/client";
import { tempDir } from "./support/host";
import { world } from "./support/world";

function wireMember(handle: string) {
  return {
    handle,
    runtime: "codex",
    agent_session_key: `native-${handle}`,
    id: `session-${handle}`,
    slot_id: `slot-${handle}`,
    status: "running",
  };
}

class Fixture implements RunnerTransport {
  calls: { method: RunnerMethod; args: object }[] = [];
  mission?: {
    id: string;
    title: unknown;
    crew_id: unknown;
    cwd: unknown;
    status: string;
  };
  members = [wireMember("coder"), wireMember("reviewer")];
  events: object[] = [];
  loseStart = false;
  losePost = false;
  phase = "working";
  missingMember: string | undefined;
  partialResume?: string;

  async call(method: RunnerMethod, args: object): Promise<unknown> {
    this.calls.push({ method, args });
    const values = record(args);
    switch (method) {
      case "crew_get":
        return { id: values.id };
      case "mission_start_impl_with_size": {
        const input = record(values.input);
        this.mission = {
          id: "mission-1",
          title: input.title,
          crew_id: input.crew_id,
          cwd: input.cwd,
          status: "running",
        };
        if (this.loseStart) throw new Error("reply lost after start");
        return { mission: this.mission };
      }
      case "mission_list":
        return this.mission === undefined ? [] : [this.mission];
      case "mission_list_archived":
        return [];
      case "mission_status":
        return {
          mission: this.mission,
          sessions: this.members,
          phase: this.phase,
          pending_ask_count: 0,
          last_event_offset: 1 + this.events.length * 64,
        };
      case "mission_post_impl": {
        const input = record(values.input);
        const event = {
          id: `event-${this.events.length + 1}`,
          mission_id: input.mission_id,
          kind: "message",
          from: "human",
          to: input.to,
          ts: "2026-11-28T00:00:00Z",
          payload: { text: input.text },
        };
        this.events.push(event);
        if (this.losePost) throw new Error("reply lost after post");
        return event;
      }
      case "mission_feed":
        return {
          mission_id: this.mission?.id,
          events: this.events.map((event) => ({ event })),
        };
      case "workbench_resume_member": {
        const member = this.members.find(
          (candidate) => candidate.id === values.session_id,
        );
        if (
          !member ||
          member.agent_session_key !== values.expected_key ||
          member.handle === this.missingMember
        )
          throw new Error("native member conversation unavailable");
        if (values.preflight === false) {
          if (member.handle === this.partialResume)
            throw new Error("connection lost during resume");
          member.status = "running";
        }
        return null;
      }
      case "mission_stop_impl":
        for (const member of this.members) member.status = "stopped";
        return this.mission;
      default:
        throw new Error(`unexpected request ${method}`);
    }
  }

  of(method: RunnerMethod) {
    return this.calls
      .filter((call) => call.method === method)
      .map((call) => call.args);
  }
}

async function setup() {
  const root = await tempDir("eta-runner-");
  const database = join(root, "eta.sqlite");
  const db = openDatabase(database);
  applyMigrations(db, loadMigrations());
  db.run(
    "INSERT INTO task (id, title, created_at, updated_at) VALUES ('task-1', 'Implement feature', 1, 1)",
  );
  const transport = new Fixture();
  return {
    db,
    database,
    transport,
    service: new RunnerExecutionService(db, transport),
    input: {
      taskId: "task-1",
      crewId: "crew-1",
      workspace: await realpath(root),
      title: "Implement feature",
      goal: "Implement and test the feature",
    },
  };
}

describe("the Runner execution service", () => {
  it("reconciles a lost start reply after reopening SQLite without starting another Mission", async () => {
    const { db, database, input, service, transport } = await setup();
    transport.loseStart = true;
    try {
      const started = await service.start(input);
      expect(started.operations[0]?.state).toBe("unknown");
      expect(started.binding.missionId).toBeNull();
    } finally {
      db.close();
    }
    const reopened = openDatabase(database);
    try {
      const afterRestart = new RunnerExecutionService(reopened, transport);
      await afterRestart.start(input);
      await expect(afterRestart.reconcile(input.taskId)).resolves.toMatchObject(
        {
          binding: {
            missionId: "mission-1",
            members: [
              { nativeThreadId: "native-coder" },
              { nativeThreadId: "native-reviewer" },
            ],
          },
          operations: [
            expect.objectContaining({ kind: "start", state: "confirmed" }),
          ],
        },
      );
      expect(transport.of("mission_start_impl_with_size")).toHaveLength(1);
    } finally {
      reopened.close();
    }
  });

  it("preflights all stopped members before attempting an exact resume and preserves their threads", async () => {
    const { db, input, service, transport } = await setup();
    try {
      await service.start(input);
      await service.stop(input.taskId, "stop-1");
      transport.missingMember = "reviewer";
      let view = await service.resume(input.taskId, "resume-rejected");
      expect(view.operations[0]).toMatchObject({
        state: "rejected",
        error: expect.stringMatching(/native member/),
      });
      expect(transport.of("workbench_resume_member")).toEqual([
        {
          mission_id: "mission-1",
          session_id: "session-coder",
          expected_key: "native-coder",
          preflight: true,
        },
        {
          mission_id: "mission-1",
          session_id: "session-reviewer",
          expected_key: "native-reviewer",
          preflight: true,
        },
      ]);
      transport.missingMember = undefined;
      view = await service.resume(input.taskId, "resume-ok");
      expect(view.operations[0]).toMatchObject({
        kind: "resume",
        state: "confirmed",
      });
      expect(
        view.mission?.members.map((member) => [
          member.nativeThreadId,
          member.status,
        ]),
      ).toEqual([
        ["native-coder", "running"],
        ["native-reviewer", "running"],
      ]);
      transport.members[0]!.agent_session_key = "foreign-thread";
      const mismatched = await service.resume(input.taskId, "resume-mismatch");
      expect(mismatched.operations[0]).toMatchObject({
        state: "rejected",
        error: expect.stringMatching(/saved native binding/),
      });
      expect(mismatched.binding.members[0]?.nativeThreadId).toBe(
        "native-coder",
      );
      expect(transport.of("workbench_resume_member")).toHaveLength(6);
    } finally {
      db.close();
    }
  });

  it("keeps a partial resume unresolved and only reconciles when the entire same roster runs", async () => {
    const { db, input, service, transport } = await setup();
    try {
      await service.start(input);
      await service.stop(input.taskId, "stop-1");
      transport.partialResume = "reviewer";
      const view = await service.resume(input.taskId, "partial-1");
      expect(view.operations[0]?.state).toBe("unknown");
      expect(view.mission?.members.map((member) => member.status)).toEqual([
        "running",
        "stopped",
      ]);
      await expect(
        service.post(input.taskId, {
          requestId: "post-1",
          text: "Continue",
          to: ["coder"],
        }),
      ).rejects.toThrow(/unresolved/);
      expect((await service.reconcile(input.taskId)).operations[0]?.state).toBe(
        "unknown",
      );
      transport.members[1]!.status = "running";
      expect((await service.reconcile(input.taskId)).operations[0]?.state).toBe(
        "confirmed",
      );
      expect(transport.of("workbench_resume_member")).toHaveLength(4);
    } finally {
      db.close();
    }
  });

  it("uses a unique log event to reconcile a message with a lost reply and never posts twice", async () => {
    const { db, input, service, transport } = await setup();
    const message = {
      requestId: "post-1",
      text: "Run acceptance tests",
      to: ["reviewer"],
    };
    try {
      await service.start(input);
      transport.losePost = true;
      expect(
        (await service.post(input.taskId, message)).operations[0]?.state,
      ).toBe("unknown");
      await service.post(input.taskId, message);
      await expect(
        service.post(input.taskId, { ...message, text: "Ship it" }),
      ).rejects.toThrow(/different work/);
      await expect(service.reconcile(input.taskId)).resolves.toMatchObject({
        operations: [
          expect.objectContaining({
            state: "confirmed",
            kind: "post",
            eventId: "event-1",
          }),
          expect.any(Object),
        ],
      });
      expect(transport.of("mission_post_impl")).toHaveLength(1);
    } finally {
      db.close();
    }
  });
});

function frame(kind: number, value: object): Buffer {
  const payload = Buffer.from(JSON.stringify(value));
  const output = Buffer.alloc(5 + payload.length);
  output.writeUInt32LE(payload.length + 1);
  output[4] = kind;
  payload.copy(output, 5);
  return output;
}

it("uses Runner's framed Unix socket with a welcome, events and a tagged result", async () => {
  const dir = await tempDir("eta-rpc-");
  const path = join(dir, "d.sock");
  const received: unknown[] = [];
  const server = createServer((socket) => {
    socket.on("data", (data: Buffer) => {
      const packet = JSON.parse(data.subarray(5).toString("utf8")) as unknown;
      received.push(packet);
      if (data[4] === 1) {
        const welcome = frame(2, {
          pid: 1,
          exe_sha256: "fixture",
          started_at: "now",
        });
        socket.write(welcome.subarray(0, 3));
        socket.write(welcome.subarray(3));
      } else {
        socket.write(
          Buffer.concat([
            frame(7, { event: { name: "mission/changed" } }),
            frame(6, { id: 1, response: { app_version: { Ok: "0.20.4" } } }),
          ]),
        );
      }
    });
  });
  server.listen(path);
  await once(server, "listening");
  try {
    await expect(new RunnerSocket(path).call("app_version", {})).resolves.toBe(
      "0.20.4",
    );
    expect(received).toEqual([
      { exe_sha256: "", client: "cli" },
      { id: 1, request: { app_version: {} } },
    ]);
  } finally {
    server.close();
  }
});

it("starts from Eta's Runner wire target in the task's own Git worktree", async () => {
  const directory = await tempDir("eta-runner-wire-");
  const path = join(directory, "d.sock");
  const fixture = new Fixture();
  const terminalAttachments: string[] = [];
  const server = createServer((socket) => {
    socket.on("data", (data: Buffer) => {
      if (data[4] === 1) {
        socket.write(
          frame(2, { pid: 1, exe_sha256: "fixture", started_at: "now" }),
        );
        return;
      }
      if (data[4] === 8) {
        const terminalId = data.readBigUInt64LE(5);
        const sessionId = data
          .subarray(15, 15 + data.readUInt16LE(13))
          .toString();
        terminalAttachments.push(sessionId);
        const header = Buffer.alloc(45);
        header.writeBigUInt64LE(terminalId);
        header.writeUInt16LE(80, 25);
        header.writeUInt16LE(24, 27);
        header.write("null", 41);
        const content = Buffer.alloc(9);
        content.writeBigUInt64LE(terminalId);
        content[8] = 1;
        const delta = Buffer.alloc(17);
        delta.writeBigUInt64LE(terminalId);
        delta[16] = 1;
        const chunks =
          sessionId === "session-coder"
            ? [Buffer.from("new PTY output")]
            : Array.from({ length: 5 }, () => Buffer.alloc(64 * 1024 - 17, 65));
        const frames = chunks.map((chunk, index) => {
          delta.writeBigUInt64LE(BigInt(index + 1), 8);
          return encodeFrame(10, Buffer.concat([delta, chunk]));
        });
        socket.write(
          Buffer.concat([
            encodeFrame(9, header),
            encodeFrame(
              18,
              Buffer.concat([content, Buffer.from("initial PTY")]),
            ),
            ...frames,
          ]),
        );
        return;
      }
      const raw = record(JSON.parse(data.subarray(5).toString("utf8")));
      const entries = Object.entries(record(raw.request));
      const [method, args] = entries[0]!;
      void fixture.call(method as RunnerMethod, record(args)).then(
        (result) =>
          socket.write(
            frame(6, { id: raw.id, response: { [method]: { Ok: result } } }),
          ),
        (error: unknown) =>
          socket.write(
            frame(6, {
              id: raw.id,
              response: { [method]: { Err: { message: String(error) } } },
            }),
          ),
      );
    });
  });
  server.listen(path);
  await once(server, "listening");

  const repository = await tempDir("eta-runner-repo-");
  execFileSync("git", ["init", "-q", "-b", "main"], { cwd: repository });
  execFileSync(
    "git",
    [
      "-c",
      "user.email=fixture@example.test",
      "-c",
      "user.name=Fixture",
      "commit",
      "-q",
      "--allow-empty",
      "-m",
      "Initialize",
    ],
    { cwd: repository },
  );
  const w = await world({ runnerSocket: path });
  try {
    const project = await w.project({ path: repository });
    const developer = await w.agent("Developer");
    const group = await w.group(project.id, [developer.id]);
    const task = w.host.product.board.create(
      {
        title: "Runner-owned change",
        description: "Develop with this Crew",
        status: "backlog",
        workspace: "worktree",
        conversationId: group.id,
      },
      { kind: "agent", agentId: developer.id },
    );

    const requirement = async <K extends keyof RequirementArgs>(
      action: K,
      args: RequirementArgs[K],
    ): Promise<RequirementResults[K]> =>
      (await w.client.call(
        "requirements",
        action,
        args,
      )) as RequirementResults[K];
    const made = await requirement("create", {
      projectId: project.id,
      title: "Deliver a reviewed change",
      spec: "A reviewer checks the committed implementation.",
      items: [{ title: "The committed implementation passes review" }],
    });
    const target = { requirementId: made.id, expectedRevision: 1 };
    const acceptanceId = made.items[0]!.id;
    await requirement("linkTask", { ...target, taskId: task.id });
    await requirement("linkCriterion", {
      ...target,
      taskId: task.id,
      acceptanceId,
    });

    const started = (await w.client.call("runner", "start", {
      taskId: task.id,
      crewId: "crew-1",
      workspace: "/var/unused-path",
    })) as RunnerExecutionView;
    expect(started).toMatchObject({
      binding: {
        taskId: task.id,
        workspace: expect.stringContaining(
          `/worktrees/${project.id}/task-${task.number}`,
        ),
      },
    });
    expect(fixture.of("mission_start_impl_with_size")).toEqual([
      expect.objectContaining({
        input: expect.objectContaining({
          goal_override: expect.stringContaining(
            `requirement ${made.id}, revision 1`,
          ),
        }),
      }),
    ]);
    await expect(
      w.client.call("runner", "openTerminal", {
        taskId: task.id,
        sessionId: "foreign-session",
      }),
    ).rejects.toThrow(/not a bound member/);
    expect(terminalAttachments).toEqual([]);
    const terminal = (await w.client.call("runner", "openTerminal", {
      taskId: task.id,
      sessionId: "session-coder",
    })) as RunnerTerminalView;
    expect(terminal).toMatchObject({
      taskId: task.id,
      sessionId: "session-coder",
      cursor: 0,
      cols: 80,
      rows: 24,
    });
    expect(Buffer.from(terminal.snapshot, "base64").toString()).toBe(
      "initial PTY",
    );
    expect(terminalAttachments).toEqual(["session-coder"]);
    await until(async () => {
      const read = record(
        await w.client.call("runner", "readTerminal", {
          terminalId: terminal.terminalId,
          cursor: 0,
        }),
      );
      return (
        read.cursor === 1 &&
        read.data === Buffer.from("new PTY output").toString("base64") &&
        read.reset === false &&
        read.closed === false
      );
    });
    await expect(
      w.client.call("runner", "closeTerminal", {
        terminalId: terminal.terminalId,
      }),
    ).resolves.toEqual({ closed: true });
    await expect(
      w.client.call("runner", "readTerminal", {
        terminalId: terminal.terminalId,
        cursor: 0,
      }),
    ).rejects.toThrow(/viewport expired/);
    const lagging = (await w.client.call("runner", "openTerminal", {
      taskId: task.id,
      sessionId: "session-reviewer",
    })) as RunnerTerminalView;
    await until(async () => {
      const read = record(
        await w.client.call("runner", "readTerminal", {
          terminalId: lagging.terminalId,
          cursor: 0,
        }),
      );
      return (
        read.cursor === 5 &&
        read.reset === true &&
        read.closed === true &&
        read.data === ""
      );
    });
    await expect(
      w.client.call("tasks", "rerun", { taskId: task.id }),
    ).rejects.toThrow(/Runner/);
    await expect(
      w.client.call("runner", "post", {
        taskId: task.id,
        requestId: "wire-post",
        text: "Verify output",
        to: ["reviewer"],
      }),
    ).resolves.toMatchObject({
      operations: [
        expect.objectContaining({
          state: "confirmed",
          kind: "post",
          eventId: "event-1",
        }),
        expect.any(Object),
      ],
    });
    await expect(
      w.client.call("runner", "feed", { taskId: task.id }),
    ).resolves.toMatchObject({
      events: [
        expect.objectContaining({ id: "event-1", recipients: ["reviewer"] }),
      ],
    });

    const capture = async () =>
      (await w.client.call("runner", "captureDelivery", {
        taskId: task.id,
        repositoryId: project.id,
      })) as RunnerDelivery;
    await expect(capture()).rejects.toThrow(/must be settled or completed/);
    fixture.phase = "ended";
    await expect(capture()).rejects.toThrow(/must be settled or completed/);
    fixture.phase = "settled";
    expect(
      w.host.db.query("SELECT id FROM workbench_runner_delivery").all(),
    ).toEqual([]);

    const cwd = started.binding.workspace;
    await writeFile(join(cwd, "implementation.txt"), "test delivery\n");
    await expect(capture()).rejects.toThrow(
      /commit all Runner worktree changes/,
    );
    execFileSync("git", ["add", "implementation.txt"], { cwd });
    execFileSync(
      "git",
      [
        "-c",
        "user.email=fixture@example.test",
        "-c",
        "user.name=Fixture",
        "commit",
        "-qm",
        "Implement feature",
      ],
      { cwd },
    );
    const sha = execFileSync("git", ["rev-parse", "HEAD"], {
      cwd,
      encoding: "utf8",
    }).trim();
    const proof = await capture();
    expect(proof).toMatchObject({
      id: expect.any(String),
      kind: "runner_delivery",
      taskId: task.id,
      projectId: project.id,
      repositoryId: project.id,
      missionId: "mission-1",
      missionPhase: "settled",
      commitSha: sha,
    });
    expect(await capture()).toEqual(proof);
    expect(
      w.host.db.query("SELECT id FROM workbench_runner_delivery").all(),
    ).toHaveLength(1);

    await requirement("setStatus", { ...target, status: "in_review" });
    const candidate = { ...target, repositoryId: project.id };
    const claim = {
      ...candidate,
      acceptanceId,
      taskId: task.id,
      runId: proof.id,
      runKind: "runner_delivery" as const,
      checkId: "implementation-review",
      kind: "review" as const,
      verdict: "passed" as const,
      summary: "The reviewer checked the committed implementation.",
      source: "runner:mission-1/review",
    };
    const previousSha = execFileSync("git", ["rev-parse", "HEAD^"], {
      cwd,
      encoding: "utf8",
    }).trim();
    await requirement("setCandidate", { ...candidate, commitSha: previousSha });
    await expect(
      requirement("recordEvidence", { ...claim, commitSha: previousSha }),
    ).rejects.toThrow(/did not record this clean Git commit/);
    await requirement("setCandidate", { ...candidate, commitSha: sha });

    const otherTask = w.host.product.board.create(
      {
        title: "Separate change",
        status: "backlog",
        workspace: "worktree",
        conversationId: group.id,
      },
      { kind: "agent", agentId: developer.id },
    );
    const otherRequirement = await requirement("create", {
      projectId: project.id,
      title: "Review another change",
      spec: "A separate review tracks a different task.",
      items: [{ title: "The separate change passes review" }],
    });
    const otherTarget = {
      requirementId: otherRequirement.id,
      expectedRevision: 1,
    };
    const otherCriterion = {
      ...otherTarget,
      taskId: otherTask.id,
      acceptanceId: otherRequirement.items[0]!.id,
    };
    await requirement("linkTask", { ...otherTarget, taskId: otherTask.id });
    await requirement("linkCriterion", otherCriterion);
    await requirement("setCandidate", {
      ...candidate,
      ...otherTarget,
      commitSha: sha,
    });
    await expect(
      requirement("recordEvidence", {
        ...claim,
        ...otherCriterion,
        commitSha: sha,
      }),
    ).rejects.toThrow(/executor run of the linked task/);
    await expect(
      requirement("accept", { ...target, note: "Mission settled." }),
    ).rejects.toThrow(/passing evidence/);
    const evidence = await requirement("recordEvidence", {
      ...claim,
      commitSha: sha,
    });
    expect(evidence).toMatchObject({
      runKind: "runner_delivery",
      runId: proof.id,
      taskId: task.id,
      commitSha: sha,
    });
    await expect(
      requirement("accept", { ...target, note: "Reviewed committed change." }),
    ).resolves.toMatchObject({
      evidenceIds: [evidence.id],
      candidates: [expect.objectContaining({ commitSha: sha })],
    });

    const revised = await requirement("revise", {
      ...target,
      title: made.title,
      spec: "The review also covers the latest requirement text.",
      changeNote: "Refresh the review scope.",
      items: [{ id: acceptanceId, title: "Review meets the new scope" }],
    });
    const revisionTwo = { requirementId: made.id, expectedRevision: 2 };
    expect(revised.currentRevision).toBe(2);
    await requirement("linkCriterion", {
      ...revisionTwo,
      acceptanceId,
      taskId: task.id,
    });
    await requirement("setCandidate", {
      ...candidate,
      ...revisionTwo,
      commitSha: sha,
    });
    const revisedClaim = { ...claim, ...revisionTwo, commitSha: sha };
    await expect(requirement("recordEvidence", revisedClaim)).rejects.toThrow(
      /did not verify requirement revision 2/,
    );
    await expect(capture()).rejects.toThrow(/new Runner dispatch/);
    await w.client.call("runner", "resume", {
      taskId: task.id,
      requestId: "reopen-same-threads",
    });
    await w.client.call("runner", "post", {
      taskId: task.id,
      requestId: "wire-post",
      text: "Verify output",
      to: ["reviewer"],
    });
    await expect(capture()).rejects.toThrow(/new Runner dispatch/);

    fixture.phase = "working";
    await w.client.call("runner", "post", {
      taskId: task.id,
      requestId: "wire-post-revision-2",
      text: "Verify the review against revision 2.",
      to: ["reviewer"],
    });
    expect(fixture.of("mission_post_impl")).toHaveLength(2);
    expect(fixture.of("mission_post_impl").at(-1)).toMatchObject({
      input: {
        text: expect.stringContaining(
          `revision 2]\n${made.title}\nThe review also covers the latest requirement text.`,
        ),
      },
    });
    await expect(capture()).rejects.toThrow(/must be settled or completed/);
    fixture.phase = "settled";
    expect(await capture()).toEqual(proof);
    expect(
      w.host.db
        .query(
          `SELECT revision, operation_id AS operationId, event_cursor AS eventCursor
         FROM workbench_runner_delivery_requirement WHERE delivery_id = ? ORDER BY revision`,
        )
        .all(proof.id),
    ).toEqual([
      { revision: 1, operationId: "wire-post", eventCursor: proof.eventCursor },
      {
        revision: 2,
        operationId: "wire-post-revision-2",
        eventCursor: proof.eventCursor + 64,
      },
    ]);
    const newEvidence = await requirement("recordEvidence", revisedClaim);
    expect(newEvidence).toMatchObject({
      runKind: "runner_delivery",
      runId: proof.id,
      revision: 2,
    });
    await requirement("setStatus", { ...revisionTwo, status: "in_review" });
    await expect(
      requirement("accept", { ...revisionTwo, note: "Reviewed revision 2." }),
    ).resolves.toMatchObject({
      evidenceIds: [newEvidence.id],
    });

    const carried = await requirement("revise", {
      ...revisionTwo,
      title: made.title,
      spec: "Record an editorial update.",
      changeNote: "The acceptance criterion is unchanged.",
      carryEvidenceFor: [acceptanceId],
    });
    expect(carried.currentRevision).toBe(3);
    expect(carried.evidence).toEqual([
      expect.objectContaining({
        runKind: "runner_delivery",
        runId: proof.id,
        carriedFrom: newEvidence.id,
      }),
    ]);
  } finally {
    w.client.close();
    server.close();
  }
});
