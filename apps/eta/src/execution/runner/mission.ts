import type { RunnerTransport } from "./socket";
import { record } from "./socket";

export interface RunnerMission {
  id: string;
  title: string;
  crewId: string | null;
  workspace: string | null;
  status: string;
  archived: boolean;
}

export interface RunnerMember {
  handle: string;
  slotId: string;
  runtime: string;
  sessionId: string;
  nativeThreadId: string | null;
}

interface LiveMember extends RunnerMember {
  status: "running" | "stopped" | "crashed";
}

export interface RunnerSnapshot {
  mission: RunnerMission;
  phase: string | null;
  members: LiveMember[];
  pendingQuestions: number;
  lastEventOffset: number;
}

export interface RunnerEvent {
  id: string;
  missionId: string;
  kind: string;
  from: string;
  recipients: string[];
  at: string;
  type: string | null;
  payload: unknown;
}

function string(value: unknown): string {
  if (typeof value !== "string" || value.length === 0)
    throw new Error("Runner returned a missing identifier or state");
  return value;
}

function optionalString(value: unknown): string | null {
  return value == null ? null : string(value);
}

function array(value: unknown): unknown[] {
  if (!Array.isArray(value))
    throw new TypeError("Runner returned an invalid list");
  return value as unknown[];
}

function runnerOffset(value: unknown): number | null {
  if (value == null) return null;
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0)
    throw new Error("Runner returned an invalid event cursor");
  return value;
}

function mission(value: unknown): RunnerMission {
  const row = record(value);
  return {
    id: string(row.id),
    title: string(row.title),
    crewId: optionalString(row.crew_id),
    workspace: optionalString(row.cwd),
    status: string(row.status),
    archived: row.archived_at != null,
  };
}

function member(value: unknown): LiveMember {
  const row = record(value);
  const status = row.status;
  if (status !== "running" && status !== "stopped" && status !== "crashed")
    throw new Error("Runner reported an unrecognized session state");
  return {
    handle: string(row.handle),
    slotId: string(row.slot_id),
    runtime: string(row.runtime),
    sessionId: string(row.id),
    nativeThreadId: optionalString(row.agent_session_key),
    status,
  };
}

function event(value: unknown): RunnerEvent {
  const row = record(value);
  return {
    id: string(row.id),
    missionId: string(row.mission_id),
    kind: string(row.kind),
    from: string(row.from),
    recipients:
      row.to == null
        ? []
        : typeof row.to === "string"
          ? [row.to]
          : array(row.to).map(string),
    at: string(row.ts),
    type: optionalString(row.type),
    payload: row.payload,
  };
}

export class RunnerMissions {
  private readonly transport: RunnerTransport;

  constructor(transport: RunnerTransport) {
    this.transport = transport;
  }

  async start(input: {
    title: string;
    goal: string;
    crewId: string;
    workspace: string;
  }): Promise<RunnerMission> {
    const result = record(
      await this.transport.call("mission_start_impl_with_size", {
        input: {
          title: input.title,
          goal_override: input.goal,
          crew_id: input.crewId,
          cwd: input.workspace,
          scope: "Infer",
          no_report: true,
        },
        initial_size: null,
      }),
    );
    return mission(result.mission);
  }

  async crews(): Promise<unknown> {
    return await this.transport.call("crew_list", {
      page: 1,
      page_size: 100,
      query: "",
    });
  }

  async requireCrew(id: string): Promise<void> {
    const crew = record(await this.transport.call("crew_get", { id }));
    if (crew.id !== id) throw new Error("Runner returned a different crew");
  }

  async list(crewId: string): Promise<RunnerMission[]> {
    const [active, archived] = await Promise.all([
      this.transport.call("mission_list", { crew_id: crewId }),
      this.transport.call("mission_list_archived", { crew_id: crewId }),
    ]);
    const missions = [...array(active), ...array(archived)].map(mission);
    return [...new Map(missions.map((entry) => [entry.id, entry])).values()];
  }

  async snapshot(id: string): Promise<RunnerSnapshot> {
    const status = record(await this.transport.call("mission_status", { id }));
    return {
      mission: mission(status.mission),
      phase: optionalString(status.phase),
      members: array(status.sessions).map(member),
      pendingQuestions:
        typeof status.pending_ask_count === "number"
          ? status.pending_ask_count
          : 0,
      lastEventOffset: runnerOffset(status.last_event_offset) ?? 0,
    };
  }

  async feed(
    id: string,
    limit: number,
    offset?: number,
  ): Promise<{ events: RunnerEvent[]; nextOffset: number | null }> {
    const feed = record(
      await this.transport.call("mission_feed", {
        args: {
          mission_id: id,
          limit,
          order: offset === undefined ? "newest_first" : "oldest_first",
          since_offset: offset,
        },
      }),
    );
    if (feed.mission_id !== id)
      throw new Error("Runner returned another mission's event feed");
    return {
      events: array(feed.events).map((entry) => event(record(entry).event)),
      nextOffset: runnerOffset(feed.next_offset),
    };
  }

  async post(id: string, text: string, to: string[]): Promise<RunnerEvent> {
    return event(
      await this.transport.call("mission_post_impl", {
        input: { mission_id: id, text, to },
      }),
    );
  }

  async resumeMember(
    missionId: string,
    member: RunnerMember,
    preflight: boolean,
  ): Promise<void> {
    await this.transport.call("workbench_resume_member", {
      mission_id: missionId,
      session_id: member.sessionId,
      expected_key: member.nativeThreadId,
      preflight,
    });
  }

  async stop(id: string): Promise<void> {
    await this.transport.call("mission_stop_impl", { id });
  }
}
