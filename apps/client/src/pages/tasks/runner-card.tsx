import type { BoardTaskDetail } from "@eta/client-contracts";
import type {
  LiveRunnerMember,
  RunnerCrewOption,
  RunnerDelivery,
  RunnerEvent,
  RunnerExecutionView,
  RunnerMember,
  RunnerOperation,
  RunnerStatusSection,
} from "../../services/workbench-types";
import type { TaskDetailState } from "./task-detail-state";
import { cleanup, effect, signal, untracked, View } from "nsh";
import {
  ActionItem,
  ActionMenu,
  Button,
  Caption,
  colors,
  Field,
  focusRing,
  Icon,
  Label,
  row,
} from "../../components";
import { StatusDot } from "../../components/status-dot";
import { showToast } from "../../components/toast";
import { border, control, icon, space, weight } from "../../components/tokens";
import { formatLocale, uiText } from "../../i18n";
import { useHost } from "../../services/host";
import { problemText } from "../../services/problem-text";
import { parseRunnerCrews } from "../../services/workbench-types";
import { Badge, Callout, CopyButton } from "../../ui";
import { activeTaskRun } from "./run-log";
import { RunnerTerminalPanel } from "./runner-terminal";

const metaLabelWidth = 96;

function shortToken(value: string): string {
  return value.length > 22 ? `${value.slice(0, 12)}…${value.slice(-6)}` : value;
}

/** Strips internal `[workbench:<id>]` correlation tag from the primary Mission title display. */
function displayMissionTitle(title: string): string {
  const cleaned = title.replace(/\s*\[workbench:[^\]]+\]\s*/gu, " ").trim();
  return cleaned || title;
}

function formatRunnerPhase(phase: string): string {
  switch (phase.toLowerCase()) {
    case "starting":
      return uiText("runnerPhaseStarting");
    case "running":
      return uiText("runnerPhaseRunning");
    case "settled":
      return uiText("runnerPhaseSettled");
    case "ended":
      return uiText("runnerPhaseEnded");
    case "stopped":
      return uiText("runnerPhaseStopped");
    case "failed":
      return uiText("runnerPhaseFailed");
    case "idle":
      return uiText("runnerPhaseIdle");
    case "pending":
      return uiText("runnerPhasePending");
    default:
      return phase;
  }
}

function formatRunnerTime(at: number | string): string {
  const date = typeof at === "number" ? new Date(at) : new Date(at);
  if (Number.isNaN(date.getTime())) return String(at);
  return date.toLocaleTimeString(formatLocale(), {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

function summarizePayload(payload: unknown): string {
  if (payload === null || payload === undefined) return "";
  if (typeof payload === "string") return payload;
  if (typeof payload === "object") {
    const obj = payload as Record<string, unknown>;
    for (const key of [
      "text",
      "message",
      "summary",
      "body",
      "content",
      "reason",
    ]) {
      if (typeof obj[key] === "string" && obj[key].trim()) {
        return obj[key].trim();
      }
    }
    try {
      const encoded = JSON.stringify(payload);
      return encoded.length > 240 ? `${encoded.slice(0, 240)}…` : encoded;
    } catch {
      return String(payload);
    }
  }
  return String(payload);
}

function memberStatusMeta(status: LiveRunnerMember["status"]) {
  switch (status) {
    case "running":
      return { label: uiText("runnerMemberRunning"), tone: "green" as const };
    case "stopped":
      return { label: uiText("runnerMemberStopped"), tone: "warning" as const };
    case "crashed":
      return { label: uiText("runnerMemberCrashed"), tone: "red" as const };
  }
}

function opStatusMeta(state: RunnerOperation["state"]) {
  switch (state) {
    case "confirmed":
      return { label: uiText("runnerOpConfirmed"), tone: "green" as const };
    case "rejected":
      return { label: uiText("runnerOpRejected"), tone: "red" as const };
    case "pending":
      return { label: uiText("runnerOpPending"), tone: "blue" as const };
    case "unknown":
      return { label: uiText("runnerOpUnknown"), tone: "warning" as const };
  }
}

/**
 * Runner collaborative Mission execution card on Task Detail.
 * Explicitly separates Runner Missions (`runner_delivery`) from standard local Codex / Eta runs (`eta_run`).
 */
export function TaskRunnerCard(props: {
  item: BoardTaskDetail;
  state: TaskDetailState;
}) {
  const host = useHost();
  const c = colors();
  const item = () => props.item;
  const parent = () => Boolean(item().children?.length);

  const runnerSupported = () => host.can("runner.inspect");
  const runnerStatus = () =>
    host.section<RunnerStatusSection>("runner", "status");
  const configured = () =>
    runnerSupported() && runnerStatus()?.configured === true;
  const unconfigured = () =>
    runnerSupported() && runnerStatus()?.configured === false;

  const view = signal<RunnerExecutionView | null | undefined>(undefined);
  const loading = signal(false);
  const loadError = signal("");
  const actionError = signal("");
  const busyAction = signal("");
  const refreshTick = signal(0);

  const crews = signal<RunnerCrewOption[]>([]);
  const crewsLoading = signal(false);
  const crewIdInput = signal("");

  const noteText = signal("");
  const selectedHandles = signal<string[]>([]);

  const opsOpen = signal(false);
  const feedOpen = signal(true);
  const feedEvents = signal<RunnerEvent[]>([]);
  const feedNextOffset = signal<number | null>(null);
  const feedLoading = signal(false);
  const feedError = signal("");

  const captureRepoId = signal("");
  const capturedDelivery = signal<RunnerDelivery | undefined>(undefined);
  const terminalSessionId = signal("");

  let lastInspectKey = "";
  let lastCrewsKey = "";
  let lastFeedKey = "";

  function refresh() {
    refreshTick.update((count) => count + 1);
  }

  // Inspect bound Runner mission only when host confirms Runner capability and `configured: true`.
  effect(() => {
    const taskId = item().id;
    const isParent = parent();
    const isReady = configured();
    const tick = refreshTick();
    if (isParent || !isReady || !taskId) {
      lastInspectKey = "";
      view.set(undefined);
      loading.set(false);
      loadError.set("");
      return;
    }
    const key = `${taskId}:${tick}`;
    if (key === lastInspectKey) return;
    lastInspectKey = key;
    let alive = true;
    loading.set(true);
    loadError.set("");
    untracked(() => {
      void host
        .call<RunnerExecutionView | null>("runner", "inspect", { taskId })
        .then(
          (result) => {
            if (!alive) return;
            view.set(result);
            loading.set(false);
          },
          (problem: unknown) => {
            if (!alive) return;
            loadError.set(problemText(problem));
            loading.set(false);
          },
        );
    });
    cleanup(() => {
      alive = false;
    });
  });

  // Load real Crew list when host confirms Runner capability (used for both start picker and bound crew display names).
  effect(() => {
    const taskId = item().id;
    const isParent = parent();
    const isReady = configured();
    const canList = host.can("runner.listCrews");
    const tick = refreshTick();
    if (isParent || !isReady || !canList) {
      if (!isReady) lastCrewsKey = "";
      return;
    }
    const key = `${taskId}:${tick}`;
    if (key === lastCrewsKey) return;
    lastCrewsKey = key;
    let alive = true;
    crewsLoading.set(true);
    untracked(() => {
      void host.call<unknown>("runner", "listCrews", {}).then(
        (raw) => {
          if (!alive) return;
          const parsed = parseRunnerCrews(raw);
          crews.set(parsed);
          if (!untracked(crewIdInput) && parsed.length > 0) {
            crewIdInput.set(parsed[0]!.id);
          }
          crewsLoading.set(false);
        },
        () => {
          if (!alive) return;
          crews.set([]);
          crewsLoading.set(false);
        },
      );
    });
    cleanup(() => {
      alive = false;
    });
  });

  // Load initial real Runner event feed when mission is bound.
  effect(() => {
    const current = view();
    const boundKey = current
      ? (current.binding.missionId ?? String(current.binding.createdAt))
      : "";
    const taskId = item().id;
    const isReady = configured();
    const canFeed = host.can("runner.feed");
    const tick = refreshTick();
    if (!boundKey || !isReady || !canFeed) {
      lastFeedKey = "";
      feedEvents.set([]);
      feedNextOffset.set(null);
      return;
    }
    const key = `${taskId}:${boundKey}:${tick}`;
    if (key === lastFeedKey) return;
    lastFeedKey = key;
    let alive = true;
    feedLoading.set(true);
    feedError.set("");
    untracked(() => {
      void host
        .call<{ events: RunnerEvent[]; nextOffset: number | null }>(
          "runner",
          "feed",
          { taskId, offset: 0, limit: 30 },
        )
        .then(
          (page) => {
            if (!alive) return;
            feedEvents.set(page.events);
            feedNextOffset.set(page.nextOffset);
            feedLoading.set(false);
          },
          (problem: unknown) => {
            if (!alive) return;
            feedError.set(problemText(problem));
            feedLoading.set(false);
          },
        );
    });
    cleanup(() => {
      alive = false;
    });
  });

  const hasActiveLocalRun = () =>
    item().runs.some((entry) => activeTaskRun(entry));
  const hasWorktree = () => item().workspace.mode === "worktree";
  const selectedCrew = () =>
    crews().find((entry) => entry.id === crewIdInput().trim());

  const liveMembers = (): LiveRunnerMember[] => view()?.mission?.members ?? [];
  const bindingMembers = (): RunnerMember[] => view()?.binding.members ?? [];
  const allMembers = () =>
    liveMembers().length > 0 ? liveMembers() : bindingMembers();

  // Clear selected terminal when switching tasks or if the member disappears.
  effect(() => {
    const taskId = item().id;
    const current = terminalSessionId();
    if (!taskId || !current) return;
    const members = allMembers();
    if (
      view() &&
      members.length > 0 &&
      !members.some((m) => m.sessionId === current)
    ) {
      terminalSessionId.set("");
    }
  });
  const unresolvedOps = () =>
    (view()?.operations ?? []).filter(
      (op) => op.state === "pending" || op.state === "unknown",
    );
  const anyMemberRunning = () =>
    liveMembers().some((member) => member.status === "running");
  const anyMemberStopped = () =>
    liveMembers().some((member) => member.status === "stopped");
  const anyMemberCrashed = () =>
    liveMembers().some((member) => member.status === "crashed");
  const missingNativeThread = () => {
    const members = liveMembers().length ? liveMembers() : bindingMembers();
    return members.some((member) => !member.nativeThreadId);
  };
  const phase = () => view()?.mission?.phase ?? null;
  const captureEligible = () =>
    Boolean(
      view() &&
        (phase() === "settled" || phase() === "ended") &&
        (view()?.mission?.pendingQuestions ?? 0) === 0 &&
        !anyMemberCrashed() &&
        unresolvedOps().length === 0,
    );

  const projects = () => host.workspaceProjects();
  const effectiveCaptureRepoId = (): string => {
    const picked = captureRepoId();
    const list = projects();
    if (picked && list.some((p) => p.id === picked)) return picked;
    const taskProjectId = item().projectId;
    if (taskProjectId && list.some((p) => p.id === taskProjectId)) {
      return taskProjectId;
    }
    return list[0]?.id ?? taskProjectId ?? "";
  };
  const effectiveCaptureRepo = () =>
    projects().find((p) => p.id === effectiveCaptureRepoId());

  async function runAction(
    name: string,
    work: () => Promise<RunnerExecutionView>,
    toastTitle: string,
  ) {
    if (busyAction()) return;
    busyAction.set(name);
    actionError.set("");
    try {
      const updated = await work();
      view.set(updated);
      showToast({ title: toastTitle });
    } catch (problem) {
      actionError.set(problemText(problem));
    } finally {
      busyAction.set("");
    }
  }

  function startMission() {
    const crewId = crewIdInput().trim();
    if (!crewId) return;
    void runAction(
      "start",
      () =>
        host.call<RunnerExecutionView>("runner", "start", {
          taskId: item().id,
          crewId,
        }),
      uiText("runnerMissionStartedToast"),
    );
  }

  function reconcileMission() {
    void runAction(
      "reconcile",
      () =>
        host.call<RunnerExecutionView>("runner", "reconcile", {
          taskId: item().id,
        }),
      uiText("runnerReconciledToast"),
    );
  }

  function strictResumeMission() {
    void runAction(
      "resume",
      () =>
        host.call<RunnerExecutionView>("runner", "resume", {
          taskId: item().id,
          requestId: crypto.randomUUID(),
        }),
      uiText("runnerResumedToast"),
    );
  }

  function stopMission() {
    void runAction(
      "stop",
      () =>
        host.call<RunnerExecutionView>("runner", "stop", {
          taskId: item().id,
          requestId: crypto.randomUUID(),
        }),
      uiText("runnerStoppedToast"),
    );
  }

  async function postToCrew() {
    const text = noteText().trim();
    if (!text || busyAction()) return;
    busyAction.set("post");
    actionError.set("");
    try {
      const to = selectedHandles();
      const updated = await host.call<RunnerExecutionView>("runner", "post", {
        taskId: item().id,
        requestId: crypto.randomUUID(),
        text,
        ...(to.length ? { to } : {}),
      });
      view.set(updated);
      noteText.set("");
      showToast({ title: uiText("runnerPostedToast") });
      refresh();
    } catch (problem) {
      actionError.set(problemText(problem));
    } finally {
      busyAction.set("");
    }
  }

  async function loadMoreFeed() {
    const next = feedNextOffset();
    if (next === null || feedLoading()) return;
    feedLoading.set(true);
    feedError.set("");
    try {
      const page = await host.call<{
        events: RunnerEvent[];
        nextOffset: number | null;
      }>("runner", "feed", {
        taskId: item().id,
        offset: next,
        limit: 30,
      });
      feedEvents.update((prev) => {
        const seen = new Set(prev.map((entry) => entry.id));
        const extra = page.events.filter((entry) => !seen.has(entry.id));
        return [...prev, ...extra];
      });
      feedNextOffset.set(page.nextOffset);
    } catch (problem) {
      feedError.set(problemText(problem));
    } finally {
      feedLoading.set(false);
    }
  }

  async function captureDelivery() {
    const repositoryId = effectiveCaptureRepoId();
    if (!repositoryId || busyAction()) return;
    busyAction.set("capture");
    actionError.set("");
    try {
      const delivery = await host.call<RunnerDelivery>(
        "runner",
        "captureDelivery",
        {
          taskId: item().id,
          repositoryId,
        },
      );
      capturedDelivery.set(delivery);
      showToast({
        title: uiText("runnerCaptureSuccessToast", {
          id: shortToken(delivery.id),
        }),
      });
    } catch (problem) {
      actionError.set(problemText(problem));
    } finally {
      busyAction.set("");
    }
  }

  function toggleRecipient(handle: string) {
    selectedHandles.update((prev) =>
      prev.includes(handle)
        ? prev.filter((itemHandle) => itemHandle !== handle)
        : [...prev, handle],
    );
  }

  return (
    <If when={!parent() && (configured() || unconfigured())}>
      <View
        testID="task-runner-card"
        style={{
          borderWidth: 1,
          borderColor:
            view()?.problem || unresolvedOps().length > 0
              ? c().warning
              : c().border,
          backgroundColor: c().surface,
        }}
      >
        <View
          style={{
            ...row,
            flexWrap: "wrap",
            gap: space[8],
            paddingVertical: space[8],
            paddingHorizontal: space[12],
            borderBottomWidth: 1,
            borderColor: c().border,
          }}
        >
          <Caption text={uiText("runnerSectionTitle")} />
          <Badge
            label={uiText("runnerKindDelivery")}
            tone="blue"
            variant="outline"
            size="caption"
          />
          <View style={{ flex: 1 }} />
          <If when={view()?.mission?.phase}>
            {(missionPhase) => (
              <Badge
                label={`${uiText("runnerPhaseLabel")}: ${formatRunnerPhase(missionPhase())}`}
                tone={
                  missionPhase() === "settled" || missionPhase() === "ended"
                    ? "green"
                    : missionPhase() === "stopped"
                      ? "warning"
                      : missionPhase() === "failed"
                        ? "red"
                        : "blue"
                }
                size="caption"
              />
            )}
          </If>
          <If when={configured()}>
            <Button
              label={uiText("runnerRefresh")}
              icon="refresh"
              iconOnly
              tone="ghost"
              size={control.sm}
              disabled={loading()}
              onPress={refresh}
            />
          </If>
        </View>

        <View style={{ padding: space[12], gap: space[12] }}>
          <If when={!configured()}>
            <Label variant="caption" tone="muted">
              {uiText("runnerNotConfigured")}
            </Label>
          </If>

          <If when={configured() && loading() && view() === undefined}>
            <Label variant="caption" tone="muted">
              {uiText("loadingEllipsis")}
            </Label>
          </If>

          <If when={loadError()}>
            {(message) => (
              <Callout
                tone="danger"
                icon="warning"
                title={message()}
                actions={
                  <Button
                    label={uiText("retry")}
                    size={control.sm}
                    onPress={refresh}
                  />
                }
              />
            )}
          </If>

          <If when={actionError()}>
            {(message) => (
              <Callout tone="danger" icon="warning" title={message()} />
            )}
          </If>

          <If when={configured() && view() === null}>
            <View style={{ gap: space[8] }}>
              <Label variant="small" weight={weight.strong}>
                {uiText("runnerUnboundTitle")}
              </Label>
              <Label variant="caption" tone="muted">
                {uiText("runnerUnboundHint")}
              </Label>

              <If when={!hasWorktree()}>
                <Callout
                  tone="warning"
                  icon="info"
                  title={uiText("runnerWorktreeRequired")}
                />
              </If>
              <If when={hasActiveLocalRun()}>
                <Callout
                  tone="warning"
                  icon="info"
                  title={uiText("runnerActiveLocalRunBlocks")}
                />
              </If>

              <If when={host.can("runner.start")}>
                <View style={{ gap: space[8] }}>
                  <View style={{ ...row, flexWrap: "wrap", gap: space[8] }}>
                    <If when={crews().length > 0}>
                      <View style={{ flex: 1, minWidth: 0 }}>
                        <ActionMenu
                          label={uiText("runnerCrewLabel")}
                          value={
                            selectedCrew()
                              ? `${selectedCrew()!.name} (${selectedCrew()!.id})`
                              : uiText("runnerCrewPlaceholder")
                          }
                          truncateValue
                          triggerStyle={{ width: "100%", height: control.md }}
                        >
                          <Each of={crews()} key={(crew) => crew.id}>
                            {(crew) => (
                              <ActionItem
                                label={crew().name}
                                detail={
                                  crew().roles.length
                                    ? `${crew().id} · ${crew().roles.join(", ")}`
                                    : crew().id
                                }
                                checked={crewIdInput().trim() === crew().id}
                                onSelect={() => crewIdInput.set(crew().id)}
                              />
                            )}
                          </Each>
                        </ActionMenu>
                      </View>
                    </If>
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <Field
                        label={uiText("runnerCrewLabel")}
                        placeholder={
                          crewsLoading()
                            ? uiText("runnerCrewLoading")
                            : uiText("runnerCrewPlaceholder")
                        }
                        value={crewIdInput()}
                        compact
                        onChange={crewIdInput.set}
                      />
                    </View>
                    <Button
                      label={uiText("runnerStartMission")}
                      icon="play"
                      tone="primary"
                      size={control.md}
                      busy={busyAction() === "start"}
                      disabled={
                        !crewIdInput().trim() ||
                        !hasWorktree() ||
                        hasActiveLocalRun() ||
                        Boolean(busyAction())
                      }
                      onPress={startMission}
                    />
                  </View>
                  <If when={!crewsLoading() && crews().length === 0}>
                    <Label variant="caption" tone="muted">
                      {uiText("runnerCrewEmpty")}
                    </Label>
                  </If>
                  <If when={!crewsLoading() && crews().length > 0}>
                    <Label variant="caption" tone="muted">
                      {uiText("runnerCrewCliHint")}
                    </Label>
                  </If>
                </View>
              </If>
            </View>
          </If>

          <If when={view()}>
            {(bound) => (
              <View style={{ gap: space[12] }}>
                <If when={bound().problem}>
                  {(problem) => (
                    <Callout tone="warning" icon="warning" title={problem()} />
                  )}
                </If>

                <If when={unresolvedOps().length > 0}>
                  <Callout
                    tone="warning"
                    icon="warning"
                    title={uiText("runnerReconcileHint")}
                    actions={
                      host.can("runner.reconcile") ? (
                        <Button
                          label={uiText("runnerReconcile")}
                          icon="refresh"
                          tone="primary"
                          size={control.sm}
                          busy={busyAction() === "reconcile"}
                          onPress={reconcileMission}
                        />
                      ) : undefined
                    }
                  />
                </If>

                <View style={{ gap: space[4] }}>
                  <RunnerMetaRow
                    label={uiText("runnerMissionLabel")}
                    value={
                      bound().binding.missionId
                        ? `${displayMissionTitle(bound().binding.missionTitle)} (${shortToken(bound().binding.missionId!)})`
                        : displayMissionTitle(bound().binding.missionTitle)
                    }
                  />
                  <RunnerMetaRow
                    label={uiText("runnerCrewLabel")}
                    value={(() => {
                      const id = bound().binding.crewId;
                      const found = crews().find((crew) => crew.id === id);
                      return found
                        ? `${found.name} (${shortToken(id)})`
                        : shortToken(id);
                    })()}
                    mono
                  />
                  <If
                    when={
                      bound().mission && bound().mission!.pendingQuestions > 0
                    }
                  >
                    <RunnerMetaRow
                      label={uiText("runnerPendingQuestionsLabel")}
                      value={String(bound().mission!.pendingQuestions)}
                      tone="warningInk"
                      mono
                    />
                  </If>
                  <RunnerMetaRow
                    label={uiText("workspace")}
                    value={bound().binding.workspace}
                    mono
                  />
                </View>

                <View style={{ gap: space[8] }}>
                  <View style={{ ...row, gap: space[8], flexWrap: "wrap" }}>
                    <Caption
                      text={uiText("runnerMembersHeading")}
                      style={{ flex: 1 }}
                    />
                    <If
                      when={
                        host.can("runner.openTerminal") &&
                        allMembers().length > 0
                      }
                    >
                      <Label variant="caption" tone="muted">
                        {uiText("runnerTerminalSessionNote")}
                      </Label>
                    </If>
                  </View>
                  <If
                    when={liveMembers().length > 0}
                    else={
                      <Each
                        of={bindingMembers()}
                        key={(member) => `${member.slotId}:${member.handle}`}
                      >
                        {(member) => (
                          <MemberRow
                            member={member()}
                            canOpenTerminal={host.can("runner.openTerminal")}
                            terminalOpen={
                              terminalSessionId() === member().sessionId
                            }
                            onToggleTerminal={() =>
                              terminalSessionId.set(
                                terminalSessionId() === member().sessionId
                                  ? ""
                                  : member().sessionId,
                              )
                            }
                          />
                        )}
                      </Each>
                    }
                  >
                    <Each
                      of={liveMembers()}
                      key={(member) => `${member.slotId}:${member.handle}`}
                    >
                      {(member) => (
                        <MemberRow
                          member={member()}
                          liveStatus={member().status}
                          canOpenTerminal={host.can("runner.openTerminal")}
                          terminalOpen={
                            terminalSessionId() === member().sessionId
                          }
                          onToggleTerminal={() =>
                            terminalSessionId.set(
                              terminalSessionId() === member().sessionId
                                ? ""
                                : member().sessionId,
                            )
                          }
                        />
                      )}
                    </Each>
                  </If>
                  <If
                    when={
                      terminalSessionId() && host.can("runner.openTerminal")
                    }
                  >
                    <RunnerTerminalPanel
                      taskId={item().id}
                      members={allMembers()}
                      selectedSessionId={terminalSessionId()}
                      hideMemberMeta={allMembers().length === 1}
                      onSelectSession={terminalSessionId.set}
                      onClose={() => terminalSessionId.set("")}
                    />
                  </If>
                </View>

                <View style={{ gap: space[4] }}>
                  <View style={{ ...row, flexWrap: "wrap", gap: space[8] }}>
                    <If
                      when={
                        host.can("runner.resume") &&
                        (anyMemberStopped() || !anyMemberRunning())
                      }
                    >
                      <Button
                        label={uiText("runnerStrictResume")}
                        icon="play"
                        tone="primary"
                        size={control.sm}
                        busy={busyAction() === "resume"}
                        disabled={
                          missingNativeThread() || Boolean(busyAction())
                        }
                        onPress={strictResumeMission}
                      />
                    </If>
                    <If when={host.can("runner.stop") && anyMemberRunning()}>
                      <Button
                        label={uiText("runnerStopMission")}
                        icon="stop"
                        tone="danger"
                        size={control.sm}
                        busy={busyAction() === "stop"}
                        disabled={Boolean(busyAction())}
                        onPress={stopMission}
                      />
                    </If>
                    <If when={host.can("runner.reconcile")}>
                      <Button
                        label={uiText("runnerReconcile")}
                        icon="refresh"
                        tone="plain"
                        size={control.sm}
                        busy={busyAction() === "reconcile"}
                        disabled={Boolean(busyAction())}
                        onPress={reconcileMission}
                      />
                    </If>
                  </View>
                  <Label
                    variant="caption"
                    tone={missingNativeThread() ? "warningInk" : "muted"}
                  >
                    {missingNativeThread()
                      ? uiText("runnerStrictResumeBlockedThread")
                      : uiText("runnerStrictResumeHint")}
                  </Label>
                </View>

                <If when={host.can("runner.post")}>
                  <View
                    style={{
                      gap: space[8],
                      paddingTop: space[8],
                      borderTopWidth: 1,
                      borderColor: c().border,
                    }}
                  >
                    <Caption text={uiText("runnerPostHeading")} />
                    <If when={bindingMembers().length > 0}>
                      <View style={{ ...row, flexWrap: "wrap", gap: space[4] }}>
                        <Button
                          label={uiText("runnerPostTargetAll")}
                          tone={
                            selectedHandles().length === 0 ? "primary" : "plain"
                          }
                          size={control.sm}
                          labelVariant="caption"
                          onPress={() => selectedHandles.set([])}
                        />
                        <Each
                          of={bindingMembers()}
                          key={(member) => member.handle}
                        >
                          {(member) => (
                            <Button
                              label={`@${member().handle}`}
                              tone={
                                selectedHandles().includes(member().handle)
                                  ? "primary"
                                  : "plain"
                              }
                              size={control.sm}
                              labelVariant="caption"
                              onPress={() => toggleRecipient(member().handle)}
                            />
                          )}
                        </Each>
                      </View>
                    </If>
                    <View style={{ ...row, gap: space[8] }}>
                      <View style={{ flex: 1, minWidth: 0 }}>
                        <Field
                          label={uiText("runnerPostHeading")}
                          placeholder={uiText("runnerPostPlaceholder")}
                          value={noteText()}
                          compact
                          onChange={noteText.set}
                          onSubmit={() => void postToCrew()}
                        />
                      </View>
                      <Button
                        label={uiText("runnerPostSend")}
                        icon="send"
                        tone="primary"
                        size={control.md}
                        busy={busyAction() === "post"}
                        disabled={!noteText().trim() || Boolean(busyAction())}
                        onPress={() => void postToCrew()}
                      />
                    </View>
                  </View>
                </If>

                <If when={host.can("runner.captureDelivery")}>
                  <View
                    style={{
                      gap: space[8],
                      padding: space[12],
                      borderWidth: 1,
                      borderColor: c().border,
                      backgroundColor: c().canvas,
                    }}
                  >
                    <View style={{ ...row, flexWrap: "wrap", gap: space[8] }}>
                      <Caption
                        text={uiText("runnerCaptureHeading")}
                        style={{ flex: 1 }}
                      />
                      <If when={projects().length > 1}>
                        <ActionMenu
                          label={uiText("requirementRepository")}
                          value={
                            effectiveCaptureRepo()?.name ??
                            effectiveCaptureRepoId()
                          }
                          truncateValue
                          triggerStyle={{ height: control.sm }}
                        >
                          <Each of={projects()} key={(project) => project.id}>
                            {(project) => (
                              <ActionItem
                                label={project().name}
                                detail={project().display}
                                checked={
                                  effectiveCaptureRepoId() === project().id
                                }
                                onSelect={() => captureRepoId.set(project().id)}
                              />
                            )}
                          </Each>
                        </ActionMenu>
                      </If>
                      <Button
                        label={uiText("runnerCaptureAction")}
                        icon="check"
                        tone={captureEligible() ? "primary" : "plain"}
                        size={control.sm}
                        busy={busyAction() === "capture"}
                        disabled={
                          !captureEligible() ||
                          !effectiveCaptureRepoId() ||
                          Boolean(busyAction())
                        }
                        onPress={() => void captureDelivery()}
                      />
                    </View>
                    <Label variant="caption" tone="muted">
                      {uiText("runnerCaptureHint")}
                    </Label>
                    <If when={capturedDelivery()}>
                      {(delivery) => (
                        <View
                          style={{
                            gap: space[4],
                            padding: space[8],
                            borderLeftWidth: border.thick,
                            borderLeftColor: c().green,
                            backgroundColor: c().surface,
                          }}
                        >
                          <Label
                            variant="caption"
                            tone="green"
                            weight={weight.strong}
                          >
                            {uiText("runnerCapturedSummary")}
                          </Label>
                          <View style={{ ...row, gap: space[8] }}>
                            <Label
                              variant="caption"
                              tone="muted"
                              style={{ width: metaLabelWidth, flexShrink: 0 }}
                            >
                              {uiText("runnerDeliveryIdLabel")}
                            </Label>
                            <Label
                              variant="caption"
                              mono
                              lines={1}
                              style={{ flex: 1, minWidth: 0 }}
                            >
                              {delivery().id}
                            </Label>
                            <CopyButton
                              value={delivery().id}
                              label={uiText("copy")}
                              iconOnly
                              tone="ghost"
                              size={control.sm}
                            />
                          </View>
                          <View style={{ ...row, gap: space[8] }}>
                            <Label
                              variant="caption"
                              tone="muted"
                              style={{ width: metaLabelWidth, flexShrink: 0 }}
                            >
                              {uiText("taskCommitLabel")}
                            </Label>
                            <Label
                              variant="caption"
                              mono
                              lines={1}
                              style={{ flex: 1, minWidth: 0 }}
                            >
                              {delivery().commitSha}
                            </Label>
                            <CopyButton
                              value={delivery().commitSha}
                              label={uiText("copy")}
                              iconOnly
                              tone="ghost"
                              size={control.sm}
                            />
                          </View>
                          <RunnerMetaRow
                            label={uiText("runnerDeliveryCursorLabel")}
                            value={`${delivery().missionPhase} · #${delivery().eventCursor}`}
                            mono
                          />
                        </View>
                      )}
                    </If>
                  </View>
                </If>
              </View>
            )}
          </If>
        </View>

        <If when={view() && view()!.operations.length > 0}>
          <View style={{ borderTopWidth: 1, borderColor: c().border }}>
            <View
              role="button"
              accessibilityLabel={uiText("runnerOperationsHeading", {
                count: view()!.operations.length,
              })}
              accessibilityState={{ expanded: opsOpen() }}
              onPress={() => opsOpen.set(!opsOpen())}
              hoverStyle={{ backgroundColor: c().selected }}
              focusVisibleStyle={focusRing(c(), "inset")}
              style={{
                ...row,
                height: space[32],
                paddingHorizontal: space[12],
                gap: space[8],
                cursor: "pointer",
              }}
            >
              <Icon
                name={opsOpen() ? "down" : "right"}
                size={icon.sm}
                tone="muted"
              />
              <Label variant="caption" tone="mutedInk" style={{ flex: 1 }}>
                {uiText("runnerOperationsHeading", {
                  count: view()!.operations.length,
                })}
              </Label>
            </View>
            <If when={opsOpen()}>
              <Each of={[...view()!.operations].reverse()} key={(op) => op.id}>
                {(op) => (
                  <View
                    style={{
                      gap: space[4],
                      paddingVertical: space[8],
                      paddingHorizontal: space[12],
                      borderTopWidth: 1,
                      borderColor: c().border,
                      backgroundColor: c().canvas,
                    }}
                  >
                    <View style={{ ...row, flexWrap: "wrap", gap: space[8] }}>
                      <Badge
                        label={opStatusMeta(op().state).label}
                        tone={opStatusMeta(op().state).tone}
                        size="caption"
                      />
                      <Label
                        variant="caption"
                        mono
                        weight={weight.strong}
                        style={{ flex: 1 }}
                      >
                        {op().kind}
                      </Label>
                      <Label variant="caption" tone="muted">
                        {formatRunnerTime(op().createdAt)}
                      </Label>
                    </View>
                    <If when={op().error}>
                      {(err) => (
                        <Label variant="caption" tone="red" mono>
                          {err()}
                        </Label>
                      )}
                    </If>
                  </View>
                )}
              </Each>
            </If>
          </View>
        </If>

        <If when={view() && host.can("runner.feed")}>
          <View style={{ borderTopWidth: 1, borderColor: c().border }}>
            <View
              role="button"
              accessibilityLabel={uiText("runnerFeedHeading")}
              accessibilityState={{ expanded: feedOpen() }}
              onPress={() => feedOpen.set(!feedOpen())}
              hoverStyle={{ backgroundColor: c().selected }}
              focusVisibleStyle={focusRing(c(), "inset")}
              style={{
                ...row,
                height: space[32],
                paddingHorizontal: space[12],
                gap: space[8],
                cursor: "pointer",
              }}
            >
              <Icon
                name={feedOpen() ? "down" : "right"}
                size={icon.sm}
                tone="muted"
              />
              <Label variant="caption" tone="mutedInk" style={{ flex: 1 }}>
                {`${uiText("runnerFeedHeading")} (${feedEvents().length})`}
              </Label>
            </View>
            <If when={feedOpen()}>
              <View
                style={{
                  padding: space[12],
                  gap: space[8],
                  borderTopWidth: 1,
                  borderColor: c().border,
                  backgroundColor: c().canvas,
                }}
              >
                <Label variant="caption" tone="muted">
                  {uiText("runnerFeedSubtitle")}
                </Label>
                <If when={feedError()}>
                  {(message) => (
                    <Callout tone="danger" icon="warning" title={message()} />
                  )}
                </If>
                <If
                  when={feedEvents().length > 0}
                  else={
                    <Label variant="caption" tone="muted">
                      {feedLoading()
                        ? uiText("loadingEllipsis")
                        : uiText("runnerFeedEmpty")}
                    </Label>
                  }
                >
                  <Each of={feedEvents()} key={(evt) => evt.id}>
                    {(evt) => (
                      <View
                        style={{
                          gap: space[2],
                          paddingVertical: space[8],
                          borderTopWidth: 1,
                          borderColor: c().border,
                        }}
                      >
                        <View
                          style={{ ...row, flexWrap: "wrap", gap: space[8] }}
                        >
                          <Badge
                            label={evt().type ?? evt().kind}
                            variant="outline"
                            size="caption"
                          />
                          <If when={evt().from}>
                            <Label
                              variant="caption"
                              weight={weight.strong}
                              mono
                            >
                              {evt().from}
                            </Label>
                          </If>
                          <If when={(evt().recipients ?? []).length > 0}>
                            <Label variant="caption" tone="muted" mono>
                              {`→ ${(evt().recipients ?? []).join(", ")}`}
                            </Label>
                          </If>
                          <View style={{ flex: 1 }} />
                          <If when={evt().at !== undefined}>
                            <Label variant="caption" tone="muted" mono>
                              {formatRunnerTime(evt().at)}
                            </Label>
                          </If>
                        </View>
                        <If when={summarizePayload(evt().payload)}>
                          {(summary) => (
                            <Label variant="caption" tone="ink">
                              {summary()}
                            </Label>
                          )}
                        </If>
                      </View>
                    )}
                  </Each>
                </If>
                <If when={feedNextOffset() !== null}>
                  <View style={{ alignSelf: "flex-start" }}>
                    <Button
                      label={uiText("runnerFeedLoadMore")}
                      tone="plain"
                      size={control.sm}
                      busy={feedLoading()}
                      onPress={() => void loadMoreFeed()}
                    />
                  </View>
                </If>
              </View>
            </If>
          </View>
        </If>
      </View>
    </If>
  );
}

function MemberRow(props: {
  member: RunnerMember;
  liveStatus?: LiveRunnerMember["status"];
  canOpenTerminal?: boolean;
  terminalOpen?: boolean;
  onToggleTerminal?: () => void;
}) {
  const c = colors();
  const statusColor = () => {
    if (props.liveStatus === "running") return c().green;
    if (props.liveStatus === "crashed") return c().red;
    if (props.liveStatus === "stopped") return c().warning;
    return c().muted;
  };
  return (
    <View
      style={{
        gap: space[4],
        padding: space[8],
        borderWidth: 1,
        borderColor: props.terminalOpen ? c().blue : c().border,
        backgroundColor: c().canvas,
      }}
    >
      <View style={{ ...row, flexWrap: "wrap", gap: space[8] }}>
        <StatusDot color={statusColor()} />
        <Label variant="small" weight={weight.strong} mono>
          {`@${props.member.handle}`}
        </Label>
        <Badge label={props.member.runtime} variant="outline" size="caption" />
        <If when={props.liveStatus}>
          {(status) => (
            <Badge
              label={memberStatusMeta(status()).label}
              tone={memberStatusMeta(status()).tone}
              size="caption"
            />
          )}
        </If>
        <If when={!props.member.nativeThreadId}>
          <Badge
            label={uiText("runnerMemberNoThread")}
            tone="warning"
            size="caption"
          />
        </If>
        <View style={{ flex: 1 }} />
        <If when={props.canOpenTerminal && props.onToggleTerminal}>
          <Button
            label={
              props.terminalOpen
                ? uiText("runnerTerminalHideAction")
                : uiText("runnerTerminalOpenAction")
            }
            icon="terminal"
            tone={props.terminalOpen ? "primary" : "plain"}
            size={control.sm}
            labelVariant="caption"
            onPress={() => props.onToggleTerminal?.()}
          />
        </If>
      </View>
      <Label variant="caption" tone="muted" mono lines={2}>
        {[
          `${uiText("runnerMemberSessionLabel")}: ${shortToken(props.member.sessionId)}`,
          `${uiText("runnerMemberThreadLabel")}: ${props.member.nativeThreadId ? shortToken(props.member.nativeThreadId) : uiText("runnerMemberNoThread")}`,
        ].join(" · ")}
      </Label>
    </View>
  );
}

function RunnerMetaRow(props: {
  label: string;
  value: string;
  mono?: boolean;
  tone?: "ink" | "warningInk";
}) {
  return (
    <View style={{ ...row, alignItems: "flex-start", gap: space[8] }}>
      <Label
        variant="caption"
        tone="muted"
        style={{ width: metaLabelWidth, flexShrink: 0 }}
      >
        {props.label}
      </Label>
      <Label
        variant="caption"
        tone={props.tone ?? "ink"}
        mono={props.mono}
        lines={2}
        style={{ flex: 1, minWidth: 0 }}
      >
        {props.value}
      </Label>
    </View>
  );
}
