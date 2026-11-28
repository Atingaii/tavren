import type { BoardTaskDetail, TaskRunView } from "@eta/client-contracts";
import type { TaskDetailState } from "./task-detail-state";
import { signal, View } from "nsh";
import {
  Button,
  Caption,
  colors,
  focusRing,
  Icon,
  Label,
  row,
} from "../../components";
import { StatusDot } from "../../components/status-dot";
import { border, control, icon, space, weight } from "../../components/tokens";
import { uiText } from "../../i18n";
import { useHost } from "../../services/host";
import { problemDetail, problemText } from "../../services/problem-text";
import { Badge } from "../../ui";
import {
  activeTaskRun,
  latestExecutorRun,
  runClock,
  runElapsed,
  runTitle,
} from "./run-log";
import { isWorkableTaskStatus } from "./task-detail-state";

const metaLabelWidth = 84;
const pixelSize = 3;
const pixelRows = {
  queued: ["000", "111", "000"],
  starting: ["010", "111", "010"],
  running: ["101", "111", "101"],
} as const;

function runHint(run: TaskRunView): string | undefined {
  switch (run.status) {
    case "queued": {
      const reasons = {
        task_busy: "taskQueueReasonBusy",
        waiting_deps: "taskQueueReasonDeps",
        machine_full: "taskQueueReasonFull",
        machine_offline: "taskQueueReasonOffline",
      } as const;
      return run.queueReason ? uiText(reasons[run.queueReason]) : undefined;
    }
    case "starting":
      return uiText("taskPixelStartingHint");
    case "running":
      return uiText("taskPixelRunningHint");
    default:
      return undefined;
  }
}

function RunPixels(props: { phase: keyof typeof pixelRows }) {
  const c = colors();
  return (
    <View
      testID={`task-loading-${props.phase}`}
      accessibilityElementsHidden
      style={{ gap: border.hair }}
    >
      <Each of={pixelRows[props.phase]}>
        {(pixels) => (
          <View style={{ ...row, gap: border.hair }}>
            <Each of={pixels().split("")}>
              {(pixel) => (
                <View
                  style={{
                    width: pixelSize,
                    height: pixelSize,
                    backgroundColor: pixel() === "1" ? c().blue : c().border,
                  }}
                />
              )}
            </Each>
          </View>
        )}
      </Each>
    </View>
  );
}

function shortId(value: string) {
  return value.length > 22 ? `${value.slice(0, 12)}…${value.slice(-6)}` : value;
}

function runIndexById(runs: TaskRunView[], runId: string | null): number {
  if (!runId) return -1;
  const executorRuns = runs.filter((entry) => entry.agentId === null);
  const index = executorRuns.findIndex((entry) => entry.id === runId);
  return index >= 0 ? index + 1 : -1;
}

function runStatusBadge(run: TaskRunView | undefined): {
  label: string;
  tone: "neutral" | "blue" | "green" | "warning" | "red";
} {
  if (!run) return { label: uiText("taskNeverRun"), tone: "neutral" };
  switch (run.status) {
    case "queued":
      return { label: uiText("taskRunQueued"), tone: "neutral" };
    case "starting":
      return { label: uiText("starting"), tone: "blue" };
    case "running":
      return { label: uiText("taskRunRunning"), tone: "blue" };
    case "completed":
      return { label: uiText("taskRunDone"), tone: "green" };
    case "failed":
      return { label: uiText("runFailed"), tone: "red" };
    case "interrupted":
      return { label: uiText("taskRunStopped"), tone: "warning" };
  }
}

/**
 * Drillable Execution & Session Continuity card (Orca-inspired provenance + explicit
 * `tasks.resume` vs `tasks.rerun` action boundary).
 */
export function TaskExecutionCard(props: {
  item: BoardTaskDetail;
  state: TaskDetailState;
  compact?: boolean;
}) {
  const host = useHost();
  const c = colors();
  const historyOpen = signal(false);
  const rawErrorOpen = signal(false);
  const item = () => props.item;
  const parent = () => Boolean(item().children?.length);
  const latest = () => latestExecutorRun(item());
  const boundSessionId = () => {
    const own = item().runs.filter((entry) => entry.agentId === null);
    for (let i = own.length - 1; i >= 0; i -= 1) {
      if (own[i]!.sessionId) return own[i]!.sessionId!;
    }
    return null;
  };
  const active = () => Boolean(latest() && activeTaskRun(latest()!));
  const now = runClock(() => item().runs.some((entry) => activeTaskRun(entry)));
  const executor = () => props.state.executor();
  const continuedFrom = () =>
    runIndexById(item().runs, latest()?.continuesRunId ?? null);
  const workspaceSummary = () => {
    const ws = item().workspace;
    if (ws.mode === "worktree") {
      return ws.branch
        ? `${ws.branch}${ws.path ? ` · ${ws.path}` : ""}`
        : (ws.path ?? uiText("taskOwnWorktree"));
    }
    return latest()?.workspace ?? ws.path ?? uiText("taskProjectDirectory");
  };
  const runErrorRaw = () =>
    props.state.runActionErrorDetail() ||
    (latest()?.status === "failed" && latest()?.error ? latest()!.error! : "");
  const runErrorShown = () =>
    props.state.runActionError() ||
    (latest()?.status === "failed" && latest()?.error
      ? problemText(latest()!.error)
      : "");
  const hasFailure = () =>
    Boolean(runErrorShown()) || latest()?.status === "failed";
  const runsNewestFirst = () => [...item().runs].reverse();
  const runActorName = (run: TaskRunView) =>
    (run.agentId === null ? executor()?.name : host.agent(run.agentId)?.name) ??
    uiText("executor");
  const resumeEligible = () =>
    props.state.canResume() && props.state.supportsResume();
  const resumeBlockedReason = () => {
    if (active() || !latest() || parent()) return "";
    if (!props.state.supportsResume()) return uiText("taskResumeUnsupported");
    if (!isWorkableTaskStatus(item().status) || item().archivedAt)
      return uiText("taskResumeNotOpen");
    return "";
  };

  const hasBody = () => Boolean(latest()) || hasFailure();

  return (
    <If when={!parent()}>
      <View
        testID="task-execution-card"
        style={{
          borderWidth: 1,
          borderColor: hasFailure() ? c().red : c().border,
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
            borderBottomWidth: hasBody() ? 1 : 0,
            borderColor: c().border,
          }}
        >
          <View style={{ ...row, gap: space[8], flex: 1, minWidth: 0 }}>
            <Caption text={uiText("taskExecutionSection")} />
            <Badge
              label={uiText("runnerKindCodex")}
              tone="neutral"
              variant="outline"
              size="caption"
            />
          </View>
          <View
            style={{ ...row, flexWrap: "wrap", gap: space[4] }}
            tooltip={latest() ? runHint(latest()!) : undefined}
          >
            <Badge
              label={
                active() && latest()
                  ? `${runStatusBadge(latest()).label} · ${runElapsed(latest()!, now())}`
                  : runStatusBadge(latest()).label
              }
              tone={runStatusBadge(latest()).tone}
              size="caption"
              leading={
                <If
                  when={
                    latest()?.status === "queued" ||
                    latest()?.status === "starting" ||
                    latest()?.status === "running"
                  }
                >
                  <RunPixels
                    phase={latest()!.status as keyof typeof pixelRows}
                  />
                </If>
              }
            />
          </View>
        </View>

        <If when={hasBody()}>
          <View
            style={{
              paddingVertical: space[8],
              paddingHorizontal: space[12],
              gap: space[8],
            }}
          >
            <If when={latest()}>
              {(run) => (
                <View style={{ gap: space[4] }}>
                  <If when={boundSessionId()}>
                    {(sessionId) => (
                      <MetaLine
                        label={uiText("taskSessionIdLabel")}
                        value={shortId(sessionId())}
                        mono
                      />
                    )}
                  </If>
                  <MetaLine
                    label={uiText("taskContinuityLabel")}
                    value={
                      continuedFrom() > 0
                        ? uiText("taskContinuityResumed", {
                            number: continuedFrom(),
                          })
                        : uiText("taskContinuityFresh")
                    }
                    tone={continuedFrom() > 0 ? "blue" : "mutedInk"}
                  />
                  <If when={executor()?.runtime}>
                    {(runtime) => (
                      <MetaLine
                        label={uiText("taskRuntimeLabel")}
                        value={`${executor()?.name ?? uiText("executor")} · ${runtime()}`}
                      />
                    )}
                  </If>
                  <If when={run().commitSha}>
                    {(sha) => (
                      <MetaLine
                        label={uiText("taskCommitLabel")}
                        value={sha().slice(0, 12)}
                        mono
                      />
                    )}
                  </If>
                  <If when={!props.compact}>
                    <MetaLine
                      label={uiText("workspace")}
                      value={workspaceSummary()}
                      mono
                    />
                  </If>
                </View>
              )}
            </If>

            <If when={hasFailure()}>
              <View
                role="alert"
                style={{
                  gap: space[4],
                  paddingVertical: space[8],
                  paddingHorizontal: space[12],
                  borderLeftWidth: border.thick,
                  borderLeftColor: c().red,
                  backgroundColor: c().redFill,
                }}
              >
                <View style={{ ...row, gap: space[8] }}>
                  <Icon name="warning" size={icon.sm} tone="red" />
                  <Label
                    variant="small"
                    tone="red"
                    weight={weight.strong}
                    style={{ flex: 1 }}
                  >
                    {uiText("taskThreadFailureTitle")}
                  </Label>
                  <If
                    when={
                      runErrorRaw() &&
                      problemDetail(runErrorRaw()) !== runErrorShown()
                    }
                  >
                    <View
                      role="button"
                      accessibilityLabel={uiText("taskShowErrorDetail")}
                      accessibilityState={{ expanded: rawErrorOpen() }}
                      onPress={() => rawErrorOpen.set(!rawErrorOpen())}
                      focusVisibleStyle={focusRing(c())}
                      style={{ cursor: "pointer" }}
                    >
                      <Label variant="caption" tone="red">
                        {rawErrorOpen()
                          ? uiText("hideDetails")
                          : uiText("taskShowErrorDetail")}
                      </Label>
                    </View>
                  </If>
                </View>
                <If when={runErrorShown()}>
                  <Label variant="small" tone="ink">
                    {runErrorShown()}
                  </Label>
                </If>
                <Label variant="caption" tone="mutedInk">
                  {uiText("taskThreadFailureHint")}
                </Label>
                <If when={rawErrorOpen() && runErrorRaw()}>
                  <Label
                    variant="caption"
                    tone="mutedInk"
                    mono
                    style={{
                      padding: space[8],
                      backgroundColor: c().canvas,
                      borderWidth: 1,
                      borderColor: c().border,
                    }}
                  >
                    {runErrorRaw()}
                  </Label>
                </If>
              </View>
            </If>

            <If when={latest()}>
              {(run) => (
                <View style={{ gap: space[4] }}>
                  <View style={{ ...row, flexWrap: "wrap", gap: space[8] }}>
                    <Button
                      label={uiText("taskInspectLog")}
                      icon="terminal"
                      tone="plain"
                      size={control.sm}
                      onPress={() => props.state.log.set(run())}
                    />
                    <If when={active()}>
                      <Button
                        label={uiText("stop")}
                        icon="stop"
                        tone="danger"
                        size={control.sm}
                        disabled={props.state.submitting()}
                        onPress={() => props.state.stop(run())}
                      />
                    </If>
                    <If when={!active()}>
                      <Button
                        label={uiText("taskResumeSession")}
                        icon="play"
                        tone="primary"
                        size={control.sm}
                        busy={props.state.resuming()}
                        disabled={!resumeEligible() || props.state.rerunning()}
                        onPress={() => void props.state.resumeTask()}
                      />
                      <If when={resumeEligible() && !props.compact}>
                        <Button
                          label={uiText("taskResumeWithInput")}
                          tone="plain"
                          size={control.sm}
                          disabled={
                            props.state.resuming() || props.state.rerunning()
                          }
                          onPress={() => props.state.resumeDialog.set(true)}
                        />
                      </If>
                      <Button
                        label={uiText("taskStartFresh")}
                        icon="refresh"
                        tone="ghost"
                        labelTone="mutedInk"
                        size={control.sm}
                        busy={props.state.rerunning()}
                        disabled={
                          !props.state.canRerun() || props.state.resuming()
                        }
                        onPress={() => props.state.rerunConfirm.set(true)}
                      />
                    </If>
                  </View>
                  <If when={!active()}>
                    <Label variant="caption" tone="muted">
                      {resumeBlockedReason() || uiText("taskResumeHint")}
                    </Label>
                  </If>
                </View>
              )}
            </If>
          </View>
        </If>

        <If when={item().runs.length > 0}>
          <View style={{ borderTopWidth: 1, borderColor: c().border }}>
            <View
              role="button"
              accessibilityLabel={uiText("taskRunHistory", {
                count: item().runs.length,
              })}
              accessibilityState={{ expanded: historyOpen() }}
              onPress={() => historyOpen.set(!historyOpen())}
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
                name={historyOpen() ? "down" : "right"}
                size={icon.sm}
                tone="muted"
              />
              <Label variant="caption" tone="mutedInk" style={{ flex: 1 }}>
                {uiText("taskRunHistory", { count: item().runs.length })}
              </Label>
            </View>
            <If when={historyOpen()}>
              <Each of={runsNewestFirst()} key={(entry) => entry.id}>
                {(entry) => {
                  const run = () => entry();
                  const isGoing = () => activeTaskRun(run());
                  const prevNumber = () =>
                    runIndexById(item().runs, run().continuesRunId);
                  return (
                    <View
                      role="button"
                      accessibilityLabel={runTitle(
                        item().runs,
                        run(),
                        runActorName(run()),
                      )}
                      onPress={() => props.state.log.set(run())}
                      hoverStyle={{ backgroundColor: c().selected }}
                      focusVisibleStyle={focusRing(c(), "inset")}
                      style={{
                        ...row,
                        gap: space[8],
                        paddingVertical: space[8],
                        paddingHorizontal: space[12],
                        borderTopWidth: 1,
                        borderColor: c().border,
                        backgroundColor: c().canvas,
                        cursor: "pointer",
                      }}
                    >
                      <StatusDot
                        color={
                          isGoing()
                            ? c().blue
                            : run().status === "completed"
                              ? c().green
                              : run().status === "failed"
                                ? c().red
                                : c().warning
                        }
                      />
                      <View style={{ flex: 1, minWidth: 0, gap: space[2] }}>
                        <View style={{ ...row, gap: space[8] }}>
                          <Label variant="small" lines={1} style={{ flex: 1 }}>
                            {runTitle(item().runs, run(), runActorName(run()))}
                          </Label>
                          <If when={run().agentId !== null}>
                            <Badge
                              label={uiText("taskCrewActivity")}
                              tone="neutral"
                              size="caption"
                            />
                          </If>
                          <If when={run().agentId === null}>
                            <Badge
                              label={
                                prevNumber() > 0
                                  ? uiText("taskContinuityResumed", {
                                      number: prevNumber(),
                                    })
                                  : uiText("taskContinuityFresh")
                              }
                              tone={prevNumber() > 0 ? "blue" : "neutral"}
                              variant="outline"
                              size="caption"
                            />
                          </If>
                        </View>
                        <Label variant="caption" tone="muted" lines={1} mono>
                          {[
                            runStatusBadge(run()).label,
                            runElapsed(run(), isGoing() ? now() : undefined),
                            run().sessionId
                              ? shortId(run().sessionId!)
                              : undefined,
                          ]
                            .filter(Boolean)
                            .join(" · ")}
                        </Label>
                        <If when={run().error}>
                          <Label variant="caption" tone="red" lines={2}>
                            {problemText(run().error)}
                          </Label>
                        </If>
                      </View>
                      <Icon name="right" size={icon.sm} tone="muted" />
                    </View>
                  );
                }}
              </Each>
            </If>
          </View>
        </If>
      </View>
    </If>
  );
}

function MetaLine(props: {
  label: string;
  value: string;
  mono?: boolean;
  tone?: "ink" | "mutedInk" | "blue";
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
