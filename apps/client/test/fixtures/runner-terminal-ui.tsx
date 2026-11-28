import type { ProjectView } from "@eta/client-contracts";
import type {
  ProjectPolicy,
  RunnerTerminalOpenResult,
  RunnerTerminalReadResult,
} from "../../src/services/workbench-types";
import { mount, signal, View } from "nsh";
import { Button, grow, Label, row } from "../../src/components";
import { space } from "../../src/components/tokens";
import { DelegationSettings } from "../../src/pages/settings/delegation";
import { RunnerTerminalPanel } from "../../src/pages/tasks/runner-terminal";
import { createHost, Host } from "../../src/services/host";

function b64(text: string): string {
  return Buffer.from(text, "utf8").toString("base64");
}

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

const members = [
  {
    handle: "lead",
    slotId: "slot-1",
    runtime: "codex",
    sessionId: "sess-lead",
    nativeThreadId: "thread-lead-1",
    status: "running" as const,
  },
  {
    handle: "reviewer",
    slotId: "slot-2",
    runtime: "codex",
    sessionId: "sess-reviewer",
    nativeThreadId: "thread-rev-2",
    status: "running" as const,
  },
];

function Fixture() {
  const host = createHost();
  const mode = signal<"terminal" | "policy">("terminal");
  const sessionId = signal("sess-lead");
  const terminalOpen = signal(true);
  const closedIds = signal<string[]>([]);
  const openCount = signal(0);

  let readStep = 0;
  let policyGetCalls = 0;

  host.state.update((state) => ({
    ...state,
    status: "open",
    ops: [
      "runner.openTerminal",
      "runner.readTerminal",
      "runner.closeTerminal",
      "workbenchPolicy.get",
      "workbenchPolicy.save",
    ],
    targets: {
      ...state.targets,
      projects: {
        sections: { list: projects },
        revisions: {},
        version: 0,
      },
    },
  }));
  host.address.set({ origin: "http://example.invalid" });
  host.call = async <T,>(target: string, action: string, args?: unknown) => {
    const input = (args ?? {}) as Record<string, unknown>;
    if (target === "runner" && action === "openTerminal") {
      const next = openCount() + 1;
      openCount.set(next);
      const sid = String(input.sessionId ?? "");
      const res: RunnerTerminalOpenResult = {
        terminalId: `term-${next}`,
        taskId: String(input.taskId ?? "task-1"),
        sessionId: sid,
        snapshot:
          sid === "sess-reviewer"
            ? b64("reviewer-pty-ready\r\n")
            : next === 1
              ? b64("lead-initial-snap\r\n")
              : b64("lead-resynced-snap\r\n"),
        cursor: 0,
        cols: 96,
        rows: 28,
      };
      return res as T;
    }
    if (target === "runner" && action === "readTerminal") {
      const tid = String(input.terminalId ?? "");
      if (tid === "term-1") {
        readStep += 1;
        if (readStep === 1) {
          const res: RunnerTerminalReadResult = {
            cursor: 1,
            data: b64("\x1B[32mlive-chunk-1\x1B[0m\r\n"),
            closed: false,
            reset: false,
          };
          return res as T;
        }
        const res: RunnerTerminalReadResult = {
          cursor: 1,
          data: "",
          closed: true,
          reset: true,
        };
        return res as T;
      }
      const res: RunnerTerminalReadResult = {
        cursor: Number(input.cursor ?? 0),
        data: "",
        closed: false,
        reset: false,
      };
      return res as T;
    }
    if (target === "runner" && action === "closeTerminal") {
      const tid = String(input.terminalId ?? "");
      closedIds.update((prev) => [...prev, tid]);
      return { closed: true } as T;
    }
    if (target === "workbenchPolicy" && action === "get") {
      policyGetCalls += 1;
      const policy: ProjectPolicy =
        policyGetCalls === 1
          ? {
              version: 2,
              runnerDelegation: false,
              autoAccept: false,
              inboundReview: false,
              createdAt: 1_700_000_000_000,
            }
          : {
              version: 3,
              runnerDelegation: true,
              autoAccept: true,
              inboundReview: false,
              createdAt: 1_700_000_050_000,
            };
      return policy as T;
    }
    if (target === "workbenchPolicy" && action === "save") {
      throw new Error("Project policy changed. Reload it before saving.");
    }
    return undefined as T;
  };

  return (
    <Host.Provider value={host}>
      <View style={grow}>
        <View style={{ ...row, gap: space[8], padding: space[8] }}>
          <Button label="switch-to-policy" onPress={() => mode.set("policy")} />
          <Label variant="caption">{`closed:${closedIds().join(",")}`}</Label>
        </View>
        <If when={mode() === "terminal" && terminalOpen()}>
          <RunnerTerminalPanel
            taskId="task-1"
            members={members}
            selectedSessionId={sessionId()}
            onSelectSession={sessionId.set}
            onClose={() => terminalOpen.set(false)}
          />
        </If>
        <If when={mode() === "policy"}>
          <DelegationSettings />
        </If>
      </View>
    </Host.Provider>
  );
}

mount(() => <Fixture />);
