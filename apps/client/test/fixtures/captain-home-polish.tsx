import type {
  AgentView,
  BoardTaskDetail,
  BoardTaskView,
  CaptainIdentitySection,
  CaptainOperationView,
  ConversationSummary,
  ProjectView,
  ProvidersView,
  TimelineSection,
} from "@eta/client-contracts";
import type {
  RunnerExecutionView,
  RunnerTerminalOpenResult,
  RunnerTerminalReadResult,
} from "../../src/services/workbench-types";
import { mount, signal, View, windowSize } from "nsh";
import { Button, grow, Label, row } from "../../src/components";
import { space } from "../../src/components/tokens";
import { CaptainCard } from "../../src/navigation/captain";
import { Conversation } from "../../src/pages/chat/conversation";
import { TaskExecutionCard } from "../../src/pages/tasks/execution-card";
import { TaskRunnerCard } from "../../src/pages/tasks/runner-card";
import { createTaskDetailState } from "../../src/pages/tasks/task-detail-state";
import { createHost, Host } from "../../src/services/host";

const now = Date.now();

const captainRow: ConversationSummary = {
  id: "captain-chat",
  projectId: "",
  kind: "captain",
  name: "Captain",
  archived: false,
  stewardId: "captain",
  participants: [
    { agentId: "captain", sessionId: null, lastSeq: 0, status: "idle" },
  ],
  lastSeq: 0,
  readSeq: 0,
  unread: 0,
  preview: "",
  lastMessageAt: null,
  createdAt: 0,
  updatedAt: 0,
};

function captainAgent(model: string): AgentView {
  return {
    id: "captain",
    name: "Captain",
    instructions: "",
    persona: "",
    runtime: "eta",
    model,
    thinkingLevel: null,
    machineId: null,
    plugins: [],
    skippedPlugins: [],
    systemRole: "captain",
    avatarSeed: null,
    avatarSeeds: [],
    home: "/home/captain",
    homeProjectId: "",
    status: "idle",
    createdAt: 0,
    updatedAt: 0,
  };
}

const sampleProject: ProjectView = {
  id: "proj-1",
  machineId: "primary",
  path: "/workspace/keeltrail",
  display: "/workspace/keeltrail",
  name: "keeltrail",
  kind: "project",
  ownerAgentId: null,
  archived: false,
  createdAt: now,
  updatedAt: now,
};

const reviewTask: BoardTaskView = {
  id: "task-review",
  number: 12,
  title: "Verify Captain readiness banner",
  status: "in_review",
  createdBy: { kind: "user", agentId: null },
  assigneeAgentId: null,
  conversationId: "captain-chat",
  runStatus: "completed",
  comments: 0,
  createdAt: now - 60_000,
  updatedAt: now - 30_000,
};

const parentReviewTask: BoardTaskView = {
  id: "task-parent-review",
  number: 14,
  title: "Parent epic waiting final wrap-up",
  status: "in_review",
  subtasks: { total: 2, done: 1 },
  createdBy: { kind: "user", agentId: null },
  assigneeAgentId: null,
  conversationId: "captain-chat",
  runStatus: "completed",
  comments: 0,
  createdAt: now - 70_000,
  updatedAt: now - 25_000,
};

const doneTask: BoardTaskView = {
  id: "task-done",
  number: 11,
  title: "Ship Runner PTY terminal",
  status: "done",
  createdBy: { kind: "user", agentId: null },
  assigneeAgentId: null,
  conversationId: "captain-chat",
  runStatus: "completed",
  comments: 0,
  createdAt: now - 120_000,
  updatedAt: now - 90_000,
};

const activeTask: BoardTaskView = {
  id: "task-active",
  number: 13,
  title: "Refactor task execution hierarchy",
  status: "in_progress",
  createdBy: { kind: "user", agentId: null },
  assigneeAgentId: null,
  conversationId: "captain-chat",
  runStatus: "running",
  comments: 0,
  createdAt: now - 20_000,
  updatedAt: now - 5_000,
};

const pendingProposal: CaptainOperationView = {
  id: "op-1",
  kind: "create_group",
  status: "pending",
  requiresApproval: true,
  actorAgentId: "captain",
  payload: {
    name: "Release squad",
    originConversationId: "captain-chat",
  },
  result: null,
  error: null,
  createdAt: now - 15_000,
  updatedAt: now - 15_000,
};

const runnerTask: BoardTaskDetail = {
  id: "task-runner",
  number: 1,
  title: "Inspect Runner console",
  description: "",
  status: "backlog",
  createdBy: { kind: "user", agentId: null },
  assigneeAgentId: null,
  conversationId: null,
  originConversationId: null,
  projectId: "proj-1",
  workspace: {
    mode: "worktree",
    branch: "feat/runner",
    path: "/tmp/wt",
    base: null,
  },
  runStatus: null,
  runs: [],
  artifacts: [],
  comments: 0,
  createdAt: now,
  updatedAt: now,
  archivedAt: null,
};

function TaskExecHarness() {
  const state = createTaskDetailState({ id: "task-runner", layout: "desktop" });
  return (
    <View style={{ padding: space[12], gap: space[12] }}>
      <TaskExecutionCard item={runnerTask} state={state} />
      <TaskRunnerCard item={runnerTask} state={state} />
    </View>
  );
}

type FixtureMode =
  | "needs-model"
  | "stale-model"
  | "loading-unloaded"
  | "needs-project"
  | "ready-busy"
  | "ready-quiet"
  | "ready-has-older"
  | "task-exec";

function Fixture() {
  const host = createHost();
  const mode = signal<FixtureMode>("needs-model");
  const modelServicesClicks = signal(0);
  const pendingRouteClicks = signal(0);

  function applyHostState(next: FixtureMode, projects: ProjectView[]) {
    const hasModel =
      next !== "needs-model" &&
      next !== "stale-model" &&
      next !== "loading-unloaded";
    const modelId =
      next === "stale-model"
        ? "anthropic:removed-model"
        : hasModel
          ? "anthropic:claude-sonnet-4"
          : "";
    const providers: ProvidersView = {
      revision: "1",
      providers:
        hasModel || next === "stale-model"
          ? [
              {
                id: "anthropic",
                name: "Anthropic",
                kind: "openai-compatible",
                baseUrl: "https://api.example.invalid",
                hasApiKey: true,
                models: [{ id: "claude-sonnet-4", name: "claude-sonnet-4" }],
              },
            ]
          : [],
    };
    const identity: CaptainIdentitySection = {
      agentId: "captain",
      name: "Captain",
      home: "/home/captain",
      model: modelId,
      conversationId: "captain-chat",
      createdAt: 0,
      conversation: captainRow,
    };
    const emptyTimeline: TimelineSection = {
      messages: [],
      hasMore: next === "ready-has-older",
      held: [],
    };
    const taskList =
      next === "ready-busy"
        ? [reviewTask, parentReviewTask, doneTask, activeTask]
        : [];
    const operations = next === "ready-busy" ? [pendingProposal] : [];

    host.state.update((state) => {
      const nextTargets: typeof state.targets = {
        ...state.targets,
        agents: {
          sections: { list: [captainAgent(modelId)] },
          revisions: {},
          version: 0,
        },
        projects: { sections: { list: projects }, revisions: {}, version: 0 },
        conversations: { sections: { list: [] }, revisions: {}, version: 0 },
        "conversations.captain-chat": {
          sections: { timeline: emptyTimeline },
          revisions: {},
          version: 0,
        },
        captain: {
          sections: {
            identity,
            operations,
            assignments: [],
          },
          revisions: {},
          version: 0,
        },
        tasks: { sections: { list: taskList }, revisions: {}, version: 0 },
        "tasks.task-runner": {
          sections: { task: runnerTask, activity: [] },
          revisions: {},
          version: 0,
        },
        runner: {
          sections: { status: { configured: true } },
          revisions: {},
          version: 0,
        },
        inbox: { sections: { list: [] }, revisions: {}, version: 0 },
        artifacts: { sections: { list: [] }, revisions: {}, version: 0 },
        requirements: { sections: { list: [] }, revisions: {}, version: 0 },
      };
      if (next === "loading-unloaded") {
        delete nextTargets.providers;
      } else {
        nextTargets.providers = {
          sections: { config: providers },
          revisions: {},
          version: 0,
        };
      }
      return {
        ...state,
        status: "open",
        ops: [
          "captain.direct",
          "captain.setModel",
          "projects.create",
          "runner.inspect",
          "runner.listCrews",
          "runner.openTerminal",
          "runner.readTerminal",
          "runner.closeTerminal",
          "runner.feed",
        ],
        targets: nextTargets,
      };
    });
  }

  applyHostState("needs-model", []);
  host.address.set({ origin: "http://example.invalid" });
  host.call = async <T,>(target: string, action: string, args?: unknown) => {
    const input = (args ?? {}) as Record<string, unknown>;
    if (target === "projects" && action === "create") {
      const created: ProjectView = {
        ...sampleProject,
        path: String(input.path ?? "/workspace/keeltrail"),
        display: String(input.path ?? "/workspace/keeltrail"),
        name: String(input.name ?? "keeltrail"),
      };
      host.state.update((state) => ({
        ...state,
        targets: {
          ...state.targets,
          projects: {
            sections: { list: [created] },
            revisions: {},
            version: 1,
          },
        },
      }));
      return { project: created } as T;
    }
    if (target === "runner" && action === "listCrews") {
      return {
        crews: [
          {
            id: "01M8G8DYSFN2HBANDVTK5PFJ25",
            name: "Core Crew",
            members: [{ handle: "coder" }],
          },
        ],
      } as T;
    }
    if (target === "runner" && action === "inspect") {
      const bound: RunnerExecutionView = {
        binding: {
          taskId: "task-runner",
          crewId: "01M8G8DYSFN2HBANDVTK5PFJ25",
          workspace: "/tmp/wt",
          missionTitle:
            "检视 Runner 控制台 [workbench:20896299-eadf-40b4-8892-ef046abb6aef]",
          missionId: "01M8G8DZ3HRW000000002C6K4S",
          members: [
            {
              handle: "coder",
              slotId: "s1",
              runtime: "claude-code",
              sessionId: "01M8G8DZHYD1000000000XF3C7",
              nativeThreadId: "df549778-d940-0000-0000-00000038163e",
            },
          ],
          createdAt: now,
        },
        mission: {
          mission: {
            id: "01M8G8DZ3HRW000000002C6K4S",
            title:
              "检视 Runner 控制台 [workbench:20896299-eadf-40b4-8892-ef046abb6aef]",
            crewId: "01M8G8DYSFN2HBANDVTK5PFJ25",
            workspace: "/tmp/wt",
            status: "running",
            archived: false,
          },
          phase: "settled",
          members: [
            {
              handle: "coder",
              slotId: "s1",
              runtime: "claude-code",
              sessionId: "01M8G8DZHYD1000000000XF3C7",
              nativeThreadId: "df549778-d940-0000-0000-00000038163e",
              status: "running",
            },
          ],
          pendingQuestions: 0,
          lastEventOffset: 0,
        },
        operations: [],
        problem: null,
      };
      return bound as T;
    }
    if (target === "runner" && action === "openTerminal") {
      const opened: RunnerTerminalOpenResult = {
        terminalId: "term-1",
        taskId: "task-runner",
        sessionId: "01M8G8DZHYD1000000000XF3C7",
        snapshot: btoa("KEELTRAIL_PTY_LIVE"),
        cursor: 1,
        cols: 80,
        rows: 24,
      };
      return opened as T;
    }
    if (target === "runner" && action === "readTerminal") {
      const read: RunnerTerminalReadResult = {
        cursor: 1,
        data: "",
        closed: false,
        reset: false,
      };
      return read as T;
    }
    if (target === "runner" && action === "closeTerminal") {
      return { closed: true } as T;
    }
    if (target === "runner" && action === "feed") {
      return { events: [], nextOffset: null } as T;
    }
    return undefined as T;
  };

  function switchMode(next: FixtureMode) {
    applyHostState(
      next,
      next === "needs-model" || next === "needs-project" ? [] : [sampleProject],
    );
    mode.set(next);
  }

  const layout = () => (windowSize().width < 600 ? "phone" : "desktop");

  return (
    <Host.Provider value={host}>
      <View style={grow}>
        <View
          style={{ ...row, flexWrap: "wrap", gap: space[4], padding: space[4] }}
        >
          <Button
            label="mode-needs-model"
            onPress={() => switchMode("needs-model")}
          />
          <Button
            label="mode-stale-model"
            onPress={() => switchMode("stale-model")}
          />
          <Button
            label="mode-loading-unloaded"
            onPress={() => switchMode("loading-unloaded")}
          />
          <Button
            label="mode-needs-project"
            onPress={() => switchMode("needs-project")}
          />
          <Button
            label="mode-ready-busy"
            onPress={() => switchMode("ready-busy")}
          />
          <Button
            label="mode-ready-quiet"
            onPress={() => switchMode("ready-quiet")}
          />
          <Button
            label="mode-ready-has-older"
            onPress={() => switchMode("ready-has-older")}
          />
          <Button
            label="mode-task-exec"
            onPress={() => switchMode("task-exec")}
          />
          <Label>{`model-services:${modelServicesClicks()}`}</Label>
          <Label>{`pending-route:${pendingRouteClicks()}`}</Label>
        </View>

        <If
          when={mode() === "task-exec"}
          else={
            <View style={{ ...row, ...grow, alignItems: "stretch" }}>
              <If when={layout() === "desktop"}>
                <View style={{ width: 240, flexShrink: 0 }}>
                  <CaptainCard selected onPress={() => {}} />
                </View>
              </If>
              <View style={grow}>
                <Conversation
                  id="captain-chat"
                  layout={layout()}
                  captain
                  onTask={() => {}}
                  onRelatedTask={() => {}}
                  onAccessLost={() => {}}
                  onRoutines={() => {}}
                  onRequirements={() => {}}
                  onAllTasks={() => {}}
                  onPending={() => pendingRouteClicks.update((n) => n + 1)}
                  onModelServices={() =>
                    modelServicesClicks.update((n) => n + 1)
                  }
                  onCloseTask={() => {}}
                />
              </View>
            </View>
          }
        >
          <TaskExecHarness />
        </If>
      </View>
    </Host.Provider>
  );
}

mount(() => <Fixture />);
