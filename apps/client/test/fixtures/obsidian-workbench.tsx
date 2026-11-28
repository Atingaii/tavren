import type {
  AgentView,
  BoardTaskView,
  CaptainIdentitySection,
  ConversationSummary,
  MachineView,
  ProjectView,
  RequirementSummary,
} from "@eta/client-contracts";
import { mount, signal, UrlScheme, View, windowSize } from "nsh";
import { Workspace } from "../../src/app/workspace";
import { Palette, palette, Screen } from "../../src/components";
import { createHost, Host } from "../../src/services/host";

const now = Date.now();

const agents: AgentView[] = [
  {
    id: "captain",
    name: "Captain",
    instructions: "",
    persona: "",
    runtime: "eta",
    model: "",
    thinkingLevel: null,
    machineId: null,
    plugins: [],
    skippedPlugins: [],
    systemRole: "captain",
    avatarSeed: null,
    avatarSeeds: [],
    home: "/home/captain",
    homeProjectId: "p1",
    status: "idle",
    createdAt: 0,
    updatedAt: 0,
  },
  {
    id: "codex-worker",
    name: "Codex Worker",
    instructions: "",
    persona: "",
    runtime: "codex",
    model: null,
    thinkingLevel: null,
    machineId: "m-primary",
    plugins: [],
    skippedPlugins: [],
    systemRole: null,
    avatarSeed: null,
    avatarSeeds: [],
    home: "/home/codex",
    homeProjectId: "p1",
    status: "idle",
    createdAt: 0,
    updatedAt: 0,
  },
];

const projects: ProjectView[] = [
  {
    id: "p1",
    machineId: "m-primary",
    path: "/Users/dev/engineering/monorepo/services/tavren-core-platform",
    display: "/Users/dev/engineering/monorepo/services/tavren-core-platform",
    name: "Tavren Core Platform",
    kind: "project",
    ownerAgentId: null,
    archived: false,
    createdAt: 0,
    updatedAt: 0,
  },
  {
    id: "p2",
    machineId: "m-primary",
    path: "/Users/dev/engineering/monorepo/services/billing-ledger",
    display: "/Users/dev/engineering/monorepo/services/billing-ledger",
    name: "Billing Ledger Service",
    kind: "project",
    ownerAgentId: null,
    archived: false,
    createdAt: 0,
    updatedAt: 0,
  },
  {
    id: "p3",
    machineId: "m-primary",
    path: "/workspace/analytics-pipeline",
    display: "analytics-pipeline",
    name: "Analytics Pipeline",
    kind: "project",
    ownerAgentId: null,
    archived: false,
    createdAt: 0,
    updatedAt: 0,
  },
  {
    id: "p4",
    machineId: "m-primary",
    path: "/workspace/auth-gateway",
    display: "auth-gateway",
    name: "Auth Gateway",
    kind: "project",
    ownerAgentId: null,
    archived: false,
    createdAt: 0,
    updatedAt: 0,
  },
  {
    id: "p5",
    machineId: "m-primary",
    path: "/workspace/edge-sync-daemon",
    display: "edge-sync-daemon",
    name: "Edge Sync Daemon",
    kind: "project",
    ownerAgentId: null,
    archived: false,
    createdAt: 0,
    updatedAt: 0,
  },
  {
    id: "p6",
    machineId: "m-primary",
    path: "/workspace/design-tokens-kit",
    display: "design-tokens-kit",
    name: "Design Tokens Kit",
    kind: "project",
    ownerAgentId: null,
    archived: false,
    createdAt: 0,
    updatedAt: 0,
  },
];

const machines: MachineView[] = [
  {
    id: "m-primary",
    name: "local-host",
    kind: "primary",
    status: "online",
    fingerprint: null,
    home: "/home/dev",
    os: "macos",
    maxActiveRuns: 2,
    createdAt: 0,
    lastSeenAt: now,
    version: "0.1.0",
    platform: "macos-arm64",
    install: null,
    protocol: null,
    updateError: null,
    tailnetNode: null,
    build: null,
  },
];

const captainConversation: ConversationSummary = {
  id: "cap-conv",
  projectId: "p1",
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
  updatedAt: now,
};

const groupConversation: ConversationSummary = {
  id: "grp-1",
  projectId: "p1",
  kind: "group",
  name: "Core Runtime",
  archived: false,
  stewardId: "codex-worker",
  participants: [
    { agentId: "codex-worker", sessionId: null, lastSeq: 1, status: "idle" },
  ],
  lastSeq: 1,
  readSeq: 1,
  unread: 0,
  preview: "Checking native Codex worker",
  lastMessageAt: now - 60_000,
  createdAt: 0,
  updatedAt: now - 60_000,
};

const captainIdentity: CaptainIdentitySection = {
  agentId: "captain",
  name: "Captain",
  home: "/home/captain",
  model: "",
  conversationId: "cap-conv",
  createdAt: 0,
  conversation: captainConversation,
};

const requirements: RequirementSummary[] = [
  {
    id: "req-1",
    projectId: "p1",
    number: 1,
    title: "Legacy audit retention specification",
    status: "accepted",
    currentRevision: 1,
    acceptance: { total: 2, met: 2 },
    createdAt: now - 90_000_000,
    updatedAt: now - 90_000_000,
  },
  {
    id: "req-2",
    projectId: "p2",
    number: 20,
    title: "Multi-currency invoice reconciliation",
    status: "in_review",
    currentRevision: 2,
    acceptance: { total: 3, met: 1 },
    createdAt: now - 4_000_000,
    updatedAt: now - 400_000,
  },
  {
    id: "req-12",
    projectId: "p1",
    number: 12,
    title: "Wire dual-agent Codex and Agy workbench flow",
    status: "in_review",
    currentRevision: 2,
    acceptance: { total: 3, met: 2 },
    createdAt: now - 3_600_000,
    updatedAt: now - 200_000,
  },
  ...Array.from({ length: 13 }, (_, idx) => ({
    id: `req-extra-${idx + 1}`,
    projectId: idx % 2 === 0 ? "p1" : "p3",
    number: 30 + idx,
    title: `Recent platform requirement ${idx + 1}`,
    status: "draft" as const,
    currentRevision: 1,
    acceptance: { total: 1, met: 0 },
    createdAt: now - (idx + 1) * 50_000,
    updatedAt: now - (idx + 1) * 10_000,
  })),
];

const tasks: BoardTaskView[] = [
  {
    id: "task-1",
    number: 1,
    title: "Archive legacy webhook replay queue",
    status: "done",
    createdBy: { kind: "agent", agentId: "captain" },
    assigneeAgentId: "codex-worker",
    conversationId: "grp-1",
    runStatus: "completed",
    comments: 0,
    createdAt: now - 95_000_000,
    updatedAt: now - 95_000_000,
  },
  {
    id: "task-42",
    number: 42,
    title: "Verify Codex CLI native dispatch",
    status: "in_review",
    createdBy: { kind: "agent", agentId: "captain" },
    assigneeAgentId: "codex-worker",
    conversationId: "grp-1",
    runStatus: "completed",
    comments: 0,
    createdAt: now - 1_200_000,
    updatedAt: now - 120_000,
  },
  ...Array.from({ length: 13 }, (_, idx) => ({
    id: `task-extra-${idx + 1}`,
    number: 50 + idx,
    title: `Active rollout step ${idx + 1}`,
    status: "in_progress" as const,
    createdBy: { kind: "agent" as const, agentId: "captain" },
    assigneeAgentId: "codex-worker",
    conversationId: "grp-1",
    runStatus: "running" as const,
    comments: 0,
    createdAt: now - (idx + 1) * 40_000,
    updatedAt: now - (idx + 1) * 5_000,
  })),
];

function Fixture() {
  const mode = (UrlScheme.url()?.split("/").at(-1) ?? "dark") as
    | "dark"
    | "light";
  const theme = signal<"dark" | "light">(mode === "light" ? "light" : "dark");
  const host = createHost();
  const list = <T,>(items: T[]) => ({
    sections: { list: items },
    revisions: {},
    version: 1,
  });

  host.state.update((state) => ({
    ...state,
    status: "open",
    ops: [
      "captain.direct",
      "requirements.list",
      "requirements.get",
      "knowledge.list",
      "agents.runtimes",
      "llm.refresh",
      "workbenchPolicy.get",
    ],
    targets: {
      agents: list(agents),
      projects: list(projects),
      machines: list(machines),
      conversations: list([captainConversation, groupConversation]),
      requirements: list(requirements),
      tasks: list(tasks),
      inbox: list([]),
      artifacts: list([]),
      providers: {
        version: 1,
        revisions: {},
        sections: { config: { revision: "r1", providers: [] } },
      },
      llm: {
        version: 1,
        revisions: {},
        sections: {
          accounts: {
            ready: true,
            connections: [],
            connectors: [{ id: "codex", name: "Codex", flow: "oauth_device" }],
          },
          quota: [],
          models: [],
        },
      },
      captain: {
        version: 1,
        revisions: {},
        sections: {
          identity: captainIdentity,
          operations: [],
          assignments: [],
        },
      },
      "conversations.cap-conv": {
        version: 1,
        revisions: {},
        sections: {
          info: {
            id: "cap-conv",
            projectId: "p1",
            kind: "captain",
            name: "Captain",
            archived: false,
            stewardId: "captain",
          },
          members: captainConversation.participants,
          timeline: { messages: [], held: [], hasMore: false },
        },
      },
      "conversations.grp-1": {
        version: 1,
        revisions: {},
        sections: {
          info: {
            id: "grp-1",
            projectId: "p1",
            kind: "group",
            name: "Core Runtime",
            archived: false,
            stewardId: "codex-worker",
          },
          members: groupConversation.participants,
          timeline: { messages: [], held: [], hasMore: false },
        },
      },
      "tasks.task-1": {
        version: 1,
        revisions: {},
        sections: {
          task: {
            ...tasks[0]!,
            description: "Archive legacy webhook replay queue.",
            artifacts: [],
            projectId: "p1",
            workspace: {
              mode: "local",
              base: { kind: "head" },
              path: null,
              branch: null,
            },
            originConversationId: "grp-1",
            runs: [],
          },
          activity: [],
        },
      },
    },
  }));
  host.address.set({ origin: "http://127.0.0.1:8787" });
  host.call = async <T,>(target: string, action: string, params?: unknown) => {
    const input = (params ?? {}) as Record<string, unknown>;
    if (target === "captain" && action === "direct") {
      return { conversationId: "cap-conv" } as T;
    }
    if (target === "agents" && action === "runtimes") {
      return {
        runtimes: [
          {
            id: "codex",
            label: "Codex",
            status: "available",
            version: "codex-cli 0.167.2",
            models: [],
          },
        ],
      } as T;
    }
    if (target === "requirements" && action === "get") {
      const requestedId =
        typeof input.requirementId === "string"
          ? input.requirementId
          : "req-12";
      const req =
        requirements.find((item) => item.id === requestedId) ??
        requirements[0]!;
      const rev = {
        id: `${req.id}-r${req.currentRevision}`,
        version: req.currentRevision,
        title: req.title,
        spec: `Details for ${req.title}.`,
        changeNote: `Summary for REQ-${req.number}`,
        createdAt: req.updatedAt,
      };
      return {
        ...req,
        revision: rev,
        revisions: [
          {
            id: rev.id,
            version: rev.version,
            title: rev.title,
            changeNote: rev.changeNote,
            createdAt: rev.createdAt,
          },
        ],
        items: [],
        tasks: [],
        repositories: [],
        documents: [],
        candidates: [],
        evidence: [],
        deliveries: [],
      } as T;
    }
    if (target === "knowledge" && action === "list") {
      const projectId =
        typeof input.projectId === "string" ? input.projectId : "p1";
      return {
        entries: [
          {
            projectId,
            slug: `${projectId}-overview`,
            version: 1,
            title:
              projectId === "p2"
                ? "Billing ledger runbook"
                : "Core platform runbook",
            body: `Knowledge body for ${projectId}.`,
            sourceIds: [],
            eventSequences: [],
            candidateId: null,
            rollbackFrom: null,
            createdAt: now - 60_000,
          },
        ],
      } as T;
    }
    return {} as T;
  };

  const width = () => windowSize().width;
  const layout = () =>
    width() < 600 ? "phone" : width() < 1200 ? "tablet" : "desktop";
  const noop = () => {};

  return (
    <Palette.Provider value={() => palette(theme())}>
      <Screen.Provider value={layout}>
        <Host.Provider value={host}>
          <View style={{ flex: 1, backgroundColor: palette(theme()).canvas }}>
            <Workspace
              layout={layout()}
              theme={theme()}
              onTheme={(next) => {
                if (next === "dark" || next === "light") theme.set(next);
              }}
              paletteId="default"
              onPalette={noop}
              flavor="mocha"
              onFlavor={noop}
              chatWidth="standard"
              onChatWidth={noop}
              chatRail={false}
              onChatRail={noop}
              onFonts={noop}
              onConnect={noop}
            />
          </View>
        </Host.Provider>
      </Screen.Provider>
    </Palette.Provider>
  );
}

mount(Fixture);
