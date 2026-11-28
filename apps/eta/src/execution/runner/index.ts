import type { Database } from "bun:sqlite";
import type { RunnerDelivery } from "./delivery";
import type {
  RunnerEvent,
  RunnerMember,
  RunnerMission,
  RunnerSnapshot,
} from "./mission";
import type { RunnerTransport } from "./socket";
import type { RunnerBinding, RunnerOperation } from "./store";
import type { RunnerTerminal } from "./terminal";
import { realpath, stat } from "node:fs/promises";
import { isAbsolute } from "node:path";
import process from "node:process";
import { captureRunnerDelivery } from "./delivery";
import { RunnerMissions } from "./mission";
import { RunnerStore } from "./store";

export { RunnerSocket } from "./socket";
export type { RunnerTransport } from "./socket";

const activeOperations = new Set<string>();

export interface RunnerExecutionView {
  binding: RunnerBinding;
  mission: RunnerSnapshot | null;
  operations: RunnerOperation[];
  problem: string | null;
}

interface PostInput {
  requestId: string;
  text: string;
  to?: string[];
}

interface Delivery {
  text: string;
  to: string[];
}

function idOf(id: string): string {
  if (!/^[\w-]{1,100}$/.test(id)) throw new Error("invalid Runner request ID");
  return id;
}

function errorOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function boundedText(value: string, limit: number, name: string): string {
  const text = value.trim();
  if (text.length < 1 || text.length > limit)
    throw new Error(`Runner ${name} must contain 1–${limit} characters`);
  return text;
}

function anotherOwnerIsRunning(ownerPid: number): boolean {
  if (ownerPid === process.pid) return false;
  try {
    process.kill(ownerPid, 0);
    return true;
  } catch (error) {
    return (error as { code?: unknown }).code !== "ESRCH";
  }
}

function sameMission(binding: RunnerBinding, mission: RunnerMission): boolean {
  return (
    mission.crewId === binding.crewId && mission.workspace === binding.workspace
  );
}

function deliveryMatches(
  event: RunnerEvent,
  missionId: string,
  delivery: Delivery,
): boolean {
  const payload = event.payload as { text?: unknown } | null | undefined;
  return (
    event.missionId === missionId &&
    event.kind === "message" &&
    event.from === "human" &&
    payload?.text === delivery.text &&
    JSON.stringify([...event.recipients].sort()) === JSON.stringify(delivery.to)
  );
}

/** Durable Runner operation intent. A transport error is an unresolved outcome, not a retry signal. */
export class RunnerExecutionService {
  private readonly db: Database;
  private readonly store: RunnerStore;
  private readonly remote: RunnerMissions;
  private readonly transport: RunnerTransport;

  constructor(db: Database, transport: RunnerTransport) {
    this.db = db;
    this.transport = transport;
    this.store = new RunnerStore(db);
    this.remote = new RunnerMissions(transport);
  }

  async listCrews(): Promise<unknown> {
    return await this.remote.crews();
  }

  hasBinding(taskId: string): boolean {
    return this.store.binding(taskId) !== undefined;
  }

  async attachTerminal(
    taskId: string,
    sessionId: string,
  ): Promise<RunnerTerminal> {
    const snapshot = await this.readBound(this.requireBinding(taskId));
    const member = snapshot.members.find(
      (bound) => bound.sessionId === sessionId,
    );
    if (member === undefined || member.nativeThreadId === null)
      throw new Error(
        "the selected Runner session is not a bound member of this task",
      );
    if (this.transport.attachTerminal === undefined)
      throw new Error(
        "this Runner connection does not provide terminal output",
      );
    return await this.transport.attachTerminal(member.sessionId);
  }

  async captureDelivery(
    taskId: string,
    repositoryId: string,
  ): Promise<RunnerDelivery> {
    return await captureRunnerDelivery(
      this.db,
      () => this.inspect(taskId),
      taskId,
      repositoryId,
    );
  }

  async start(input: {
    taskId: string;
    crewId: string;
    workspace: string;
    title: string;
    goal: string;
  }): Promise<RunnerExecutionView> {
    if (!isAbsolute(input.workspace))
      throw new Error("Runner requires an absolute task workspace");
    const workspace = await realpath(input.workspace);
    if (!(await stat(workspace)).isDirectory())
      throw new Error("Runner task workspace must be a directory");
    const goal = boundedText(input.goal, 16_000, "goal");
    const title = boundedText(input.title, 200, "title");
    const crewId = idOf(input.crewId);
    if (!this.hasBinding(input.taskId)) await this.remote.requireCrew(crewId);
    const operation = this.store.start(
      input.taskId,
      crewId,
      workspace,
      title,
      goal,
    );
    const binding = this.requireBinding(input.taskId);
    if (binding.crewId !== input.crewId || binding.workspace !== workspace)
      throw new Error(
        "the task is already bound to another Runner crew or workspace",
      );
    if (operation !== undefined) {
      await this.track(operation, async () => {
        const mission = await this.remote.start({
          title: binding.missionTitle,
          workspace,
          crewId: binding.crewId,
          goal: this.store.dispatchText(operation, goal),
        });
        if (
          !sameMission(binding, mission) ||
          mission.title !== binding.missionTitle
        )
          throw new Error(
            "Runner returned a different mission from the requested start",
          );
        this.store.bind(input.taskId, operation, mission.id);
      });
    }
    return (await this.inspect(input.taskId))!;
  }

  async inspect(taskId: string): Promise<RunnerExecutionView | undefined> {
    const binding = this.store.binding(taskId);
    if (binding === undefined) return undefined;
    let mission: RunnerSnapshot | null = null;
    let problem: string | null = null;
    if (binding.missionId !== null) {
      try {
        mission = await this.readBound(binding);
      } catch (error) {
        problem = errorOf(error);
      }
    }
    return {
      binding: this.requireBinding(taskId),
      mission,
      operations: this.store.history(taskId),
      problem,
    };
  }

  async reconcile(taskId: string): Promise<RunnerExecutionView> {
    const binding = this.requireBinding(taskId);
    const operation = this.store.outstanding(taskId);
    if (
      operation !== undefined &&
      !activeOperations.has(operation.id) &&
      (operation.state === "unknown" ||
        !anotherOwnerIsRunning(operation.ownerPid))
    ) {
      if (operation.state === "pending")
        this.store.finish(
          operation.id,
          "unknown",
          "the Eta host stopped before confirming the Runner operation",
        );
      if (operation.kind === "start") {
        const matches = (await this.remote.list(binding.crewId)).filter(
          (mission) =>
            sameMission(binding, mission) &&
            mission.title === binding.missionTitle,
        );
        if (matches.length > 1)
          throw new Error(
            "multiple Runner missions match the same start intent",
          );
        if (matches[0] !== undefined)
          this.store.bind(taskId, operation.id, matches[0].id);
      } else if (operation.kind === "post") {
        await this.reconcilePost(
          this.missionId(binding),
          operation.id,
          JSON.parse(operation.input) as Delivery,
          operation.eventCursor,
        );
      } else if (operation.kind === "resume") {
        const snapshot = await this.readBound(binding);
        if (
          snapshot.members.length > 0 &&
          snapshot.members.every((member) => member.status === "running")
        )
          this.store.finish(operation.id, "confirmed");
      }
    }
    return (await this.inspect(taskId))!;
  }

  private async reconcilePost(
    missionId: string,
    operationId: string,
    delivery: Delivery,
    initialCursor: number | null,
  ): Promise<void> {
    let cursor = initialCursor ?? 0;
    const sent = {
      ...delivery,
      text: this.store.dispatchText(operationId, delivery.text),
    };
    // Keep a bounded amount of work per request if the crew produced a long feed.
    for (let page = 0; page < 4; page += 1) {
      const { events, nextOffset } = await this.remote.feed(
        missionId,
        500,
        cursor,
      );
      const matches = events.filter((event) =>
        deliveryMatches(event, missionId, sent),
      );
      if (matches.length > 1)
        throw new Error(
          "multiple Runner events match the same delivery intent",
        );
      if (matches[0] !== undefined) {
        this.store.finish(operationId, "confirmed", null, matches[0].id);
        return;
      }
      if (nextOffset === null || nextOffset <= cursor) return;
      this.store.cursor(operationId, nextOffset);
      cursor = nextOffset;
    }
  }

  async resume(
    taskId: string,
    requestId: string,
  ): Promise<RunnerExecutionView> {
    const binding = this.requireBinding(taskId);
    const id = idOf(requestId);
    const missionId = this.missionId(binding);
    if (this.store.begin(taskId, id, "resume", {})) {
      await this.track(id, async () => {
        let stopped: RunnerMember[];
        try {
          const current = await this.readBound(binding);
          if (
            current.mission.archived ||
            current.mission.status !== "running" ||
            current.members.length === 0
          )
            throw new Error(
              "the Runner mission no longer has a resumable roster",
            );
          if (current.members.some((member) => member.nativeThreadId === null))
            throw new Error(
              "Runner has not recorded all member native thread IDs",
            );
          stopped = current.members.filter(
            (member) => member.status !== "running",
          );
          for (const member of stopped)
            await this.remote.resumeMember(missionId, member, true);
        } catch (error) {
          this.store.finish(id, "rejected", errorOf(error));
          return;
        }
        for (const member of stopped)
          await this.remote.resumeMember(missionId, member, false);
        const resumed = await this.readBound(this.requireBinding(taskId));
        if (resumed.members.some((member) => member.status !== "running"))
          throw new Error(
            "some Runner members are not active after the resume request",
          );
        this.store.finish(id, "confirmed");
      });
    }
    return (await this.inspect(taskId))!;
  }

  async post(taskId: string, input: PostInput): Promise<RunnerExecutionView> {
    const binding = this.requireBinding(taskId);
    const missionId = this.missionId(binding);
    const id = idOf(input.requestId);
    const delivery = {
      text: `[Workbench request ${id}]\n\n${boundedText(input.text, 16_000, "input")}`,
      to: [...new Set((input.to ?? []).map(idOf))].sort(),
    };
    if (this.store.begin(taskId, id, "post", delivery)) {
      await this.track(id, async () => {
        try {
          const snapshot = await this.readBound(binding);
          const members = snapshot.members.filter(
            (member) =>
              delivery.to.length === 0 || delivery.to.includes(member.handle),
          );
          if (
            snapshot.mission.archived ||
            snapshot.mission.status !== "running" ||
            members.length === 0 ||
            (delivery.to.length > 0 && members.length !== delivery.to.length) ||
            members.some(
              (member) =>
                member.status !== "running" || member.nativeThreadId === null,
            )
          )
            throw new Error(
              "every addressed Runner member must have its saved thread open",
            );
          this.store.cursor(id, snapshot.lastEventOffset);
        } catch (error) {
          this.store.finish(id, "rejected", errorOf(error));
          return;
        }
        const sent = {
          ...delivery,
          text: this.store.dispatchText(id, delivery.text),
        };
        const event = await this.remote.post(missionId, sent.text, sent.to);
        if (!deliveryMatches(event, missionId, sent))
          throw new Error("Runner acknowledged a different mission message");
        this.store.finish(id, "confirmed", null, event.id);
      });
    }
    return (await this.inspect(taskId))!;
  }

  async stop(taskId: string, requestId: string): Promise<RunnerExecutionView> {
    const binding = this.requireBinding(taskId);
    const missionId = this.missionId(binding);
    const id = idOf(requestId);
    if (this.store.begin(taskId, id, "stop", {})) {
      await this.track(id, async () => {
        try {
          await this.readBound(binding);
        } catch (error) {
          this.store.finish(id, "rejected", errorOf(error));
          return;
        }
        await this.remote.stop(missionId);
        this.store.finish(id, "confirmed");
      });
    }
    return (await this.inspect(taskId))!;
  }

  async feed(
    taskId: string,
    options: { offset?: number; limit?: number } = {},
  ) {
    const binding = this.requireBinding(taskId);
    if (
      options.offset !== undefined &&
      (!Number.isSafeInteger(options.offset) || options.offset < 0)
    )
      throw new Error("invalid Runner event cursor");
    const limit = options.limit ?? 50;
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 500)
      throw new Error("Runner event limit must be 1–500");
    await this.readBound(binding);
    return await this.remote.feed(
      this.missionId(binding),
      limit,
      options.offset,
    );
  }

  private async track(
    id: string,
    operation: () => Promise<void>,
  ): Promise<void> {
    activeOperations.add(id);
    try {
      await operation();
    } catch (error) {
      this.store.finish(id, "unknown", errorOf(error));
    } finally {
      activeOperations.delete(id);
    }
  }

  private requireBinding(taskId: string): RunnerBinding {
    const binding = this.store.binding(taskId);
    if (binding === undefined)
      throw new Error("the task has no Runner mission");
    return binding;
  }

  private missionId(binding: RunnerBinding): string {
    if (binding.missionId === null)
      throw new Error("the Runner mission start is unresolved");
    return binding.missionId;
  }

  private async readBound(binding: RunnerBinding): Promise<RunnerSnapshot> {
    const id = this.missionId(binding);
    const snapshot = await this.remote.snapshot(id);
    if (snapshot.mission.id !== id || !sameMission(binding, snapshot.mission))
      throw new Error(
        "the Runner mission identity, crew, or workspace changed",
      );

    const members: RunnerMember[] = snapshot.members.map(
      ({ status: _status, ...member }) => member,
    );
    if (
      new Set(members.map((member) => member.slotId)).size !== members.length ||
      new Set(members.map((member) => member.sessionId)).size !== members.length
    )
      throw new Error("Runner returned duplicate member identities");
    const saved = new Map(
      binding.members.map((member) => [member.slotId, member]),
    );
    if (saved.size > 0 && members.length !== saved.size)
      throw new Error(
        "the Runner mission roster differs from the saved binding",
      );
    for (const member of members) {
      const prior = saved.get(member.slotId);
      if (
        saved.size > 0 &&
        (prior === undefined ||
          prior.sessionId !== member.sessionId ||
          prior.runtime !== member.runtime ||
          prior.handle !== member.handle ||
          (prior.nativeThreadId !== null &&
            prior.nativeThreadId !== member.nativeThreadId))
      )
        throw new Error(
          `the Runner member @${member.handle} differs from its saved native binding`,
        );
    }
    if (
      JSON.stringify(binding.members) !== JSON.stringify(members) &&
      !this.store.remember(binding.taskId, binding.members, members)
    )
      throw new Error(
        "the Runner binding changed while it was being inspected",
      );
    return snapshot;
  }
}
