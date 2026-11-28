import { expect, test } from "nsh/test";
import { backAction } from "../src/app/back";
import {
  buildWorkspaceUrl,
  parseWorkspaceUrl,
} from "../src/navigation/location";
import { captainReadiness } from "../src/pages/chat/captain-readiness";
import { createHost } from "../src/services/host";
import {
  isPolicyConflictError,
  parseRunnerCrews,
} from "../src/services/workbench-types";

test("parses and builds Knowledge entry deep links with slugs and project query", () => {
  const parsed = parseWorkspaceUrl(
    "http://127.0.0.1:8787/knowledge/auth-token-refresh?project=proj-1&host=http%3A%2F%2F127.0.0.1%3A8787",
  );
  expect(parsed.page).toBe("knowledge");
  expect(parsed.knowledgeSlug).toBe("auth-token-refresh");
  expect(parsed.knowledgeProject).toBe("proj-1");

  const built = buildWorkspaceUrl(
    "http://127.0.0.1:8787/?host=http%3A%2F%2F127.0.0.1%3A8787",
    {
      page: "knowledge",
      knowledgeSlug: "auth-token-refresh",
      knowledgeProject: "proj-1",
    },
  );
  const url = new URL(built);
  expect(url.pathname).toBe("/knowledge/auth-token-refresh");
  expect(url.searchParams.get("project")).toBe("proj-1");
  expect(url.searchParams.get("host")).toBe("http://127.0.0.1:8787");
});

test("preserves Requirement -> Task return context in deep links", () => {
  const built = buildWorkspaceUrl("http://127.0.0.1:8787/requirements/req-7", {
    page: "tasks",
    task: "task-42",
    from: "requirements",
    fromId: "req-7",
  });
  const parsed = parseWorkspaceUrl(built);
  expect(parsed.page).toBe("tasks");
  expect(parsed.task).toBe("task-42");
  expect(parsed.from).toBe("requirements");
  expect(parsed.fromId).toBe("req-7");
});

test("closes phone requirement and knowledge details before exiting app", () => {
  expect(
    backAction({
      overlay: "absent",
      settings: undefined,
      task: false,
      requirement: true,
      phone: true,
      page: "requirements",
      conversation: false,
      onboarding: false,
    }),
  ).toEqual({ kind: "close-requirement" });

  expect(
    backAction({
      overlay: "absent",
      settings: undefined,
      task: false,
      knowledge: true,
      phone: true,
      page: "knowledge",
      conversation: false,
      onboarding: false,
    }),
  ).toEqual({ kind: "close-knowledge" });
});

test("parses Runner crews defensively and detects policy version conflicts", () => {
  expect(parseRunnerCrews(null)).toEqual([]);
  expect(
    parseRunnerCrews({
      crews: [
        {
          id: "core-dev",
          name: "Core Dev",
          members: [{ handle: "lead" }, { handle: "reviewer" }],
        },
      ],
    }),
  ).toEqual([
    {
      id: "core-dev",
      name: "Core Dev",
      description: undefined,
      roles: ["lead", "reviewer"],
    },
  ]);

  expect(
    isPolicyConflictError(
      new Error("Project policy changed. Reload it before saving."),
    ),
  ).toBe(true);
  expect(isPolicyConflictError(new Error("Network timeout"))).toBe(false);
});

test("captainReadiness distinguishes loading, obsolete gateway/custom models, valid providers, and hosts without model listing", () => {
  const host = createHost();
  const project = {
    id: "p1",
    machineId: "primary",
    path: "/workspace/keeltrail",
    display: "/workspace/keeltrail",
    name: "keeltrail",
    kind: "project" as const,
    ownerAgentId: null,
    archived: false,
    createdAt: 0,
    updatedAt: 0,
  };
  const agent = (model: string) => ({
    id: "captain",
    name: "Captain",
    instructions: "",
    persona: "",
    runtime: "eta" as const,
    model,
    thinkingLevel: null,
    machineId: null,
    plugins: [],
    skippedPlugins: [],
    systemRole: "captain" as const,
    avatarSeed: null,
    avatarSeeds: [],
    home: "/home/captain",
    homeProjectId: "p1",
    status: "idle" as const,
    createdAt: 0,
    updatedAt: 0,
  });

  // 1. Connecting host is explicitly loading, never prematurely ready.
  host.state.update((state) => ({ ...state, status: "connecting" }));
  expect(captainReadiness(host).phase).toBe("loading");

  // 2. Live host with gateway llm: valid available model -> ready; unavailable/obsolete llm: -> needs_model (stale).
  host.state.update((state) => ({
    ...state,
    status: "open",
    ops: [
      "captain.direct",
      "captain.setModel",
      "llm.refresh",
      "projects.create",
    ],
    targets: {
      agents: {
        sections: { list: [agent("llm:gpt-5")] },
        revisions: {},
        version: 0,
      },
      projects: { sections: { list: [project] }, revisions: {}, version: 0 },
      providers: {
        sections: { config: { revision: "1", providers: [] } },
        revisions: {},
        version: 0,
      },
      llm: {
        sections: {
          models: [{ id: "gpt-5", name: "GPT-5", available: true }],
        },
        revisions: {},
        version: 0,
      },
    },
  }));
  expect(captainReadiness(host).phase).toBe("ready");

  host.state.update((state) => ({
    ...state,
    targets: {
      ...state.targets,
      agents: {
        sections: { list: [agent("llm:removed-gpt")] },
        revisions: {},
        version: 1,
      },
    },
  }));
  expect(captainReadiness(host)).toMatchObject({
    phase: "needs_model",
    modelReady: false,
    modelStale: true,
  });

  // 3. Valid configured custom provider with hasApiKey=true and empty model list is not falsely gated.
  host.state.update((state) => ({
    ...state,
    ops: ["captain.direct", "captain.setModel", "projects.create"],
    targets: {
      agents: {
        sections: { list: [agent("custom:my-model")] },
        revisions: {},
        version: 2,
      },
      projects: { sections: { list: [project] }, revisions: {}, version: 0 },
      providers: {
        sections: {
          config: {
            revision: "2",
            providers: [
              {
                id: "custom",
                name: "Custom",
                kind: "openai-compatible",
                baseUrl: "https://api.example.invalid",
                hasApiKey: true,
                models: [],
              },
            ],
          },
        },
        revisions: {},
        version: 1,
      },
    },
  }));
  expect(captainReadiness(host).phase).toBe("ready");

  // Native bindings from the Host are independent of the HTTP provider catalogue.
  for (const runtime of ["codex", "antigravity"] as const) {
    host.state.update((state) => ({
      ...state,
      targets: {
        agents: {
          sections: {
            list: [{ ...agent(`${runtime}:native-default`), runtime }],
          },
          revisions: {},
          version: 3,
        },
        projects: { sections: { list: [project] }, revisions: {}, version: 0 },
      },
    }));
    expect(captainReadiness(host)).toMatchObject({
      phase: "ready",
      modelReady: true,
      modelStale: false,
    });
  }

  // 4. Client/host that cannot list providers (missing.providers=true) is not gated.
  host.state.update((state) => ({
    ...state,
    missing: { ...state.missing, providers: true },
    targets: {
      agents: {
        sections: { list: [agent("custom:any-model")] },
        revisions: {},
        version: 3,
      },
      projects: { sections: { list: [project] }, revisions: {}, version: 0 },
    },
  }));
  expect(captainReadiness(host).phase).toBe("ready");
});
