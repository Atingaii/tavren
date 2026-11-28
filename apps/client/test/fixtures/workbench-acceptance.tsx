import type {
  BoardTaskDetail,
  ProjectView,
  RequirementDetail,
  RequirementSummary,
} from "@eta/client-contracts";
import type {
  KnowledgeCandidate,
  KnowledgeRevision,
  KnowledgeStatus,
  RunnerExecutionView,
} from "../../src/services/workbench-types";
import { mount, signal, View } from "nsh";
import { Button, grow, Label, row } from "../../src/components";
import { space } from "../../src/components/tokens";
import { ProposeCandidateModal } from "../../src/pages/knowledge/dialogs";
import { KnowledgeWorkspace } from "../../src/pages/knowledge/knowledge";
import { RequirementDetailPane } from "../../src/pages/requirements/detail";
import { TaskRunnerCard } from "../../src/pages/tasks/runner-card";
import { createTaskDetailState } from "../../src/pages/tasks/task-detail-state";
import { createHost, Host, useHost } from "../../src/services/host";

const projects: ProjectView[] = [
  {
    id: "proj-1",
    machineId: "primary",
    path: "/workspace/keeltrail",
    display: "/workspace/keeltrail",
    name: "keeltrail",
    kind: "project",
    ownerAgentId: null,
    archived: false,
    createdAt: 0,
    updatedAt: 0,
  },
];

const reqSummary: RequirementSummary = {
  id: "req-1",
  projectId: "proj-1",
  number: 1,
  title: "Strict resume & PTY visibility",
  status: "in_review",
  currentRevision: 2,
  acceptance: { met: 1, total: 1 },
  createdAt: 1_700_000_000_000,
  updatedAt: 1_700_000_100_000,
};

const reqDetail: RequirementDetail = {
  id: "req-1",
  projectId: "proj-1",
  number: 1,
  title: "Strict resume & PTY visibility",
  status: "in_review",
  currentRevision: 2,
  revision: {
    id: "rev-2",
    version: 2,
    title: "Strict resume & PTY visibility",
    spec: "Verify read-only Runner PTY and non-duplicated revision labels.",
    changeNote: "Add Runner PTY support",
    createdAt: 1_700_000_100_000,
  },
  revisions: [
    {
      id: "rev-2",
      version: 2,
      title: "Strict resume & PTY visibility",
      changeNote: "Add Runner PTY support",
      createdAt: 1_700_000_100_000,
    },
    {
      id: "rev-1",
      version: 1,
      title: "Strict resume & PTY visibility",
      changeNote: "Initial draft",
      createdAt: 1_700_000_000_000,
    },
  ],
  items: [
    {
      id: "crit-1",
      title: "PTY view is read-only",
      description: "Input uses runner.post",
      state: "passed",
      taskIds: ["task-1"],
    },
  ],
  repositories: [
    {
      id: "proj-1",
      machineId: "primary",
      name: "keeltrail",
      path: "/workspace/keeltrail",
    },
  ],
  documents: [
    {
      documentId: "doc-1",
      version: 1,
      revision: 1,
      kind: "engineering",
      title: "PTY Architecture",
      source: "docs/runner.md",
      sourceVersion: "v1",
      mediaType: "text/markdown",
      sha256: "abcdef0123456789",
      size: 256,
      derivedFrom: null,
      createdAt: 1_700_000_000_000,
    },
  ],
  tasks: [
    {
      taskId: "task-1",
      taskNumber: 7,
      title: "Wire Runner PTY",
      repositoryId: "proj-1",
    },
  ],
  candidates: [
    {
      repositoryId: "proj-1",
      commitSha: "1111111111111111111111111111111111111111",
      createdAt: 1_700_000_020_000,
    },
  ],
  evidence: [
    {
      id: "ev-1",
      revision: 2,
      acceptanceId: "crit-1",
      taskId: "task-1",
      runId: "deliv-1",
      runKind: "runner_delivery",
      repositoryId: "proj-1",
      commitSha: "1111111111111111111111111111111111111111",
      checkId: "pty-read-only",
      kind: "test",
      verdict: "passed",
      summary: "Runner PTY verified",
      source: "runner:delivery",
      carriedFrom: null,
      revoked: null,
      runFinishedAt: 1_700_000_040_000,
      createdAt: 1_700_000_050_000,
    },
  ],
  deliveries: [],
  acceptance: { met: 1, total: 1 },
  createdAt: 1_700_000_000_000,
  updatedAt: 1_700_000_100_000,
};

const stoppedTask: BoardTaskDetail = {
  id: "task-1",
  number: 7,
  title: "Wire Runner PTY",
  description: "Implement read-only PTY panel.",
  status: "in_progress",
  createdBy: { kind: "user", agentId: null },
  assigneeAgentId: null,
  conversationId: null,
  originConversationId: null,
  projectId: "proj-1",
  workspace: {
    mode: "worktree",
    branch: "feat/pty",
    path: "/tmp/wt",
    base: null,
  },
  runStatus: null,
  runs: [],
  artifacts: [],
  comments: 0,
  createdAt: 1_700_000_000_000,
  updatedAt: 1_700_000_050_000,
  archivedAt: null,
};

const baseOps = [
  "knowledge.list",
  "knowledge.history",
  "knowledge.candidates",
  "knowledge.propose",
  "knowledge.publish",
  "knowledge.reject",
  "knowledge.rollback",
  "knowledge.sources",
  "knowledge.activity",
  "knowledge.status",
  "requirements.list",
  "requirements.get",
];

const runnerOps = [
  "runner.inspect",
  "runner.resume",
  "runner.openTerminal",
  "runner.readTerminal",
  "runner.closeTerminal",
  "runner.feed",
];

function RunnerHarness(props: { mode: "absent" | "unconfigured" | "stopped" }) {
  const host = useHost();
  host.state.update((state) => {
    const nextTargets = { ...state.targets };
    if (props.mode === "absent") {
      delete nextTargets.runner;
    } else {
      nextTargets.runner = {
        sections: { status: { configured: props.mode === "stopped" } },
        revisions: {},
        version: 0,
      };
    }
    return {
      ...state,
      ops: props.mode === "absent" ? baseOps : [...baseOps, ...runnerOps],
      targets: nextTargets,
    };
  });
  const state = createTaskDetailState({ id: "task-1", layout: "desktop" });
  return <TaskRunnerCard item={stoppedTask} state={state} />;
}

function Fixture() {
  const host = createHost();
  const viewMode = signal<
    | "knowledge"
    | "propose"
    | "requirement"
    | "runner-absent"
    | "runner-unconfigured"
    | "runner-stopped"
  >("knowledge");
  const openedTask = signal("");
  const reqLayout = signal<"desktop" | "phone">("phone");
  const inspectCalls = signal(0);

  let entries: KnowledgeRevision[] = [
    {
      projectId: "proj-1",
      slug: "runner-pty",
      version: 2,
      title: "Runner PTY Protocol",
      body: "Current v2 content.",
      sourceIds: [],
      eventSequences: [42],
      candidateId: null,
      rollbackFrom: null,
      createdAt: 1_700_000_100_000,
    },
  ];
  let revisions: KnowledgeRevision[] = [
    entries[0]!,
    {
      projectId: "proj-1",
      slug: "runner-pty",
      version: 1,
      title: "Runner PTY Protocol",
      body: "Initial v1 content.",
      sourceIds: [],
      eventSequences: [10],
      candidateId: null,
      rollbackFrom: null,
      createdAt: 1_700_000_000_000,
    },
  ];
  let candidates: KnowledgeCandidate[] = [
    {
      id: "kc-1",
      projectId: "proj-1",
      slug: "runner-strict-resume",
      title: "Strict Resume Rules",
      body: "Always preserve nativeThreadId.",
      rationale: "Captured from Dreaming",
      baseVersion: 0,
      sourceIds: [],
      eventSequences: [44],
      dreamRunId: "dr-1",
      state: "pending",
      createdAt: 1_700_000_200_000,
      reviewedAt: null,
      reviewNote: null,
      publishedVersion: null,
    },
  ];

  host.state.update((state) => ({
    ...state,
    status: "open",
    ops: [...baseOps, ...runnerOps],
    targets: {
      ...state.targets,
      projects: { sections: { list: projects }, revisions: {}, version: 0 },
      requirements: {
        sections: { list: [reqSummary] },
        revisions: {},
        version: 0,
      },
      "tasks.task-1": {
        sections: { task: stoppedTask, activity: [] },
        revisions: {},
        version: 0,
      },
    },
  }));
  host.address.set({ origin: "http://example.invalid" });
  host.call = async <T,>(target: string, action: string, args?: unknown) => {
    const input = (args ?? {}) as Record<string, unknown>;
    if (target === "knowledge") {
      if (action === "list") return { entries } as T;
      if (action === "history") return { revisions } as T;
      if (action === "candidates") return { candidates } as T;
      if (action === "sources") return { sources: [] } as T;
      if (action === "activity") return { events: [] } as T;
      if (action === "status") {
        const status: KnowledgeStatus = {
          available: true,
          schedules: [],
          runs: [],
          gitCheckpoint: 44,
        };
        return status as T;
      }
      if (action === "propose") {
        const created: KnowledgeCandidate = {
          id: "kc-2",
          projectId: "proj-1",
          slug: String(input.slug ?? ""),
          title: String(input.title ?? ""),
          body: String(input.body ?? ""),
          rationale: String(input.rationale ?? ""),
          baseVersion: 0,
          sourceIds: [],
          eventSequences: [],
          dreamRunId: null,
          state: "pending",
          createdAt: 1_700_000_250_000,
          reviewedAt: null,
          reviewNote: null,
          publishedVersion: null,
        };
        candidates = [created, ...candidates];
        return { candidate: created } as T;
      }
      if (action === "publish") {
        const published: KnowledgeRevision = {
          projectId: "proj-1",
          slug: "runner-strict-resume",
          version: 1,
          title: "Strict Resume Rules",
          body: "Always preserve nativeThreadId.",
          sourceIds: [],
          eventSequences: [44],
          candidateId: "kc-1",
          rollbackFrom: null,
          createdAt: 1_700_000_300_000,
        };
        entries = [published, ...entries];
        candidates = candidates.map((c) =>
          c.id === input.candidateId
            ? { ...c, state: "published", publishedVersion: 1 }
            : c,
        );
        return { entry: published } as T;
      }
      if (action === "rollback") {
        const next: KnowledgeRevision = {
          projectId: "proj-1",
          slug: "runner-pty",
          version: 3,
          title: "Runner PTY Protocol",
          body: "Initial v1 content.",
          sourceIds: [],
          eventSequences: [10],
          candidateId: null,
          rollbackFrom: 1,
          createdAt: 1_700_000_400_000,
        };
        entries = entries.map((e) => (e.slug === "runner-pty" ? next : e));
        revisions = [next, ...revisions];
        return { entry: next } as T;
      }
    }
    if (target === "requirements" && action === "get") {
      return reqDetail as T;
    }
    if (target === "runner" && action === "inspect") {
      inspectCalls.update((n) => n + 1);
      const bound: RunnerExecutionView = {
        binding: {
          taskId: "task-1",
          crewId: "core-crew",
          workspace: "/tmp/wt",
          missionTitle:
            "Wire Runner PTY [workbench:7a8f2e10-9c4b-4a20-8e1f-000000000001]",
          missionId: "mission-1",
          members: [
            {
              handle: "lead",
              slotId: "s1",
              runtime: "codex",
              sessionId: "sess-stopped",
              nativeThreadId: "thread-persisted-1",
            },
          ],
          createdAt: 1_700_000_000_000,
        },
        mission: {
          mission: {
            id: "mission-1",
            title:
              "Wire Runner PTY [workbench:7a8f2e10-9c4b-4a20-8e1f-000000000001]",
            crewId: "core-crew",
            workspace: "/tmp/wt",
            status: "stopped",
            archived: false,
          },
          phase: "stopped",
          members: [
            {
              handle: "lead",
              slotId: "s1",
              runtime: "codex",
              sessionId: "sess-stopped",
              nativeThreadId: "thread-persisted-1",
              status: "stopped",
            },
          ],
          pendingQuestions: 0,
          lastEventOffset: 1,
        },
        operations: [],
        problem: null,
      };
      return bound as T;
    }
    if (target === "runner" && action === "feed") {
      return {
        events: [
          {
            id: "evt-1",
            kind: "event",
            type: "mission.dispatched",
            from: "runner",
            recipients: ["lead"],
            at: 1_700_000_010_000,
            payload: {
              text: "Dispatched [workbench:7a8f2e10-9c4b-4a20-8e1f-000000000001]",
            },
          },
        ],
        nextOffset: null,
      } as T;
    }
    return undefined as T;
  };

  return (
    <Host.Provider value={host}>
      <View style={grow}>
        <View
          style={{ ...row, flexWrap: "wrap", gap: space[4], padding: space[4] }}
        >
          <Button
            label="mode-knowledge"
            onPress={() => viewMode.set("knowledge")}
          />
          <Button
            label="mode-propose"
            onPress={() => viewMode.set("propose")}
          />
          <Button
            label="mode-req-phone"
            onPress={() => {
              reqLayout.set("phone");
              viewMode.set("requirement");
            }}
          />
          <Button
            label="mode-req-desktop"
            onPress={() => {
              reqLayout.set("desktop");
              viewMode.set("requirement");
            }}
          />
          <Button
            label="mode-runner-absent"
            onPress={() => viewMode.set("runner-absent")}
          />
          <Button
            label="mode-runner-off"
            onPress={() => viewMode.set("runner-unconfigured")}
          />
          <Button
            label="mode-runner-stopped"
            onPress={() => viewMode.set("runner-stopped")}
          />
          <Label>{`inspect-calls:${inspectCalls()}`}</Label>
          <If when={openedTask()}>
            {(id) => (
              <Button label={`opened-task:${id()}`} onPress={() => {}} />
            )}
          </If>
        </View>

        <If when={viewMode() === "knowledge"}>
          <KnowledgeWorkspace
            layout="desktop"
            onOpenPolicy={() => {}}
            onOpenAgents={() => {}}
          />
        </If>
        <If when={viewMode() === "propose"}>
          <ProposeCandidateModal
            projectId="proj-1"
            sources={[]}
            phone={false}
            onCreated={() => viewMode.set("knowledge")}
            onClose={() => viewMode.set("knowledge")}
          />
        </If>
        <If when={viewMode() === "requirement"}>
          <RequirementDetailPane
            requirementId="req-1"
            layout={reqLayout()}
            onRevisionChange={() => {}}
            onOpenTask={openedTask.set}
          />
        </If>
        <If when={viewMode() === "runner-absent"}>
          <RunnerHarness mode="absent" />
        </If>
        <If when={viewMode() === "runner-unconfigured"}>
          <RunnerHarness mode="unconfigured" />
        </If>
        <If when={viewMode() === "runner-stopped"}>
          <RunnerHarness mode="stopped" />
        </If>
      </View>
    </Host.Provider>
  );
}

mount(() => <Fixture />);
