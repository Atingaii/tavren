import type {
  DreamKind,
  DreamRun,
  DreamSchedule,
  EngineeringRetrospective,
  KnowledgeStatus,
} from "../../services/workbench-types";
import { cleanup, effect, signal, View } from "nsh";
import {
  Button,
  Caption,
  colors,
  grow,
  Label,
  Markdown,
  row,
  SmoothScroll,
} from "../../components";
import { showToast } from "../../components/toast";
import { ToggleSwitch } from "../../components/toggle-switch";
import { control, space, weight } from "../../components/tokens";
import { uiText, useText } from "../../i18n";
import { useHost } from "../../services/host";
import { problemText } from "../../services/problem-text";
import { Badge, Callout, Segmented } from "../../ui";
import { scheduleFor } from "../routines/schedule";
import {
  dreamKindLabel,
  DreamScheduleModal,
  formatKnowledgeDate,
} from "./dialogs";

const contentMaxWidth = 960;
const cardMinWidth = 220;
const dayMs = 86_400_000;

export function DreamingRetroPane(props: {
  projectId: string;
  status: KnowledgeStatus | undefined;
  statusError: string;
  phone: boolean;
  onStatusChanged: () => void;
  onOpenAgents: () => void;
}) {
  const host = useHost();
  const c = colors();
  const text = useText();
  const runningKind = signal<DreamKind | undefined>(undefined);
  const togglingKind = signal<DreamKind | undefined>(undefined);
  const syncing = signal(false);
  const editingSchedule = signal<DreamSchedule | undefined>(undefined);

  const windowDays = signal<"7" | "30">("7");
  const retro = signal<EngineeringRetrospective | undefined>(undefined);
  const retroLoading = signal(false);
  const retroError = signal("");
  const retroTick = signal(0);

  effect(() => {
    const projectId = props.projectId;
    const days = Number(windowDays());
    retroTick();
    if (!projectId || !host.can("knowledge.retrospective")) {
      retro.set(undefined);
      retroLoading.set(false);
      return;
    }
    let alive = true;
    retroLoading.set(true);
    retroError.set("");
    const to = Date.now();
    const from = to - days * dayMs;
    void host
      .call<EngineeringRetrospective>("knowledge", "retrospective", {
        projectId,
        from,
        to,
      })
      .then(
        (result) => {
          if (!alive) return;
          retro.set(result);
          retroLoading.set(false);
        },
        (problem: unknown) => {
          if (!alive) return;
          retroError.set(problemText(problem));
          retroLoading.set(false);
        },
      );
    cleanup(() => {
      alive = false;
    });
  });

  async function triggerDream(kind: DreamKind) {
    if (runningKind()) return;
    runningKind.set(kind);
    try {
      await host.call("knowledge", "run", { projectId: props.projectId, kind });
      showToast({
        title: uiText("knowledgeDreamTriggeredToast", {
          kind: dreamKindLabel(kind),
        }),
      });
      props.onStatusChanged();
    } catch (problem) {
      showToast({
        title: uiText("saveFailed"),
        body: problemText(problem),
        tone: "red",
      });
    } finally {
      runningKind.set(undefined);
    }
  }

  async function toggleSchedule(schedule: DreamSchedule, enabled: boolean) {
    if (togglingKind()) return;
    togglingKind.set(schedule.kind);
    try {
      await host.call("knowledge", "configure", {
        projectId: props.projectId,
        kind: schedule.kind,
        schedule: schedule.schedule,
        timezone: schedule.timezone,
        enabled,
      });
      showToast({
        title: uiText("knowledgeScheduleSavedToast", {
          kind: dreamKindLabel(schedule.kind),
        }),
      });
      props.onStatusChanged();
    } catch (problem) {
      showToast({
        title: uiText("saveFailed"),
        body: problemText(problem),
        tone: "red",
      });
    } finally {
      togglingKind.set(undefined);
    }
  }

  async function syncGit() {
    if (syncing()) return;
    syncing.set(true);
    try {
      const result = await host.call<{ synced: number }>(
        "knowledge",
        "sync",
        {},
      );
      showToast({
        title: uiText("knowledgeSyncedToast", { count: result.synced }),
      });
      props.onStatusChanged();
    } catch (problem) {
      showToast({
        title: uiText("saveFailed"),
        body: problemText(problem),
        tone: "red",
      });
    } finally {
      syncing.set(false);
    }
  }

  const totalRuns = () =>
    (retro()?.runs ?? []).reduce((sum, entry) => sum + entry.runs, 0);
  const totalStrictResumes = () =>
    (retro()?.runs ?? []).reduce((sum, entry) => sum + entry.strictResumes, 0);
  const hasRetroActivity = () => {
    const data = retro();
    if (!data) return false;
    return (
      data.runs.length > 0 ||
      data.failures.length > 0 ||
      data.repeatExecutions > 0 ||
      data.firstChecks.length > 0 ||
      data.answeredTaskQuestions > 0 ||
      data.runnerOperations.length > 0
    );
  };

  return (
    <SmoothScroll style={grow}>
      <View
        style={{
          width: "100%",
          maxWidth: contentMaxWidth,
          alignSelf: "center",
          padding: props.phone ? space[16] : space[24],
          gap: space[20],
        }}
      >
        <If when={props.statusError}>
          {(message) => (
            <Callout
              tone="danger"
              icon="warning"
              title={uiText("knowledgeLoadErrorTitle")}
              description={message()}
            />
          )}
        </If>

        <If when={props.status && !props.status.available}>
          <Callout
            tone="warning"
            icon="warning"
            title={uiText("knowledgeModelMissingTitle")}
            description={uiText("knowledgeModelMissingDescription")}
            actions={
              <Button
                label={uiText("knowledgeOpenAgentSettings")}
                size={control.sm}
                onPress={props.onOpenAgents}
              />
            }
          />
        </If>

        <View style={{ gap: space[12] }}>
          <View
            style={{
              ...row,
              flexWrap: "wrap",
              justifyContent: "space-between",
              gap: space[8],
            }}
          >
            <Caption text={uiText("knowledgeDreamingSection")} />
            <View style={{ ...row, flexWrap: "wrap", gap: space[8] }}>
              <If when={host.can("knowledge.run")}>
                <Button
                  label={uiText("knowledgeRunDaily")}
                  icon="play"
                  tone="primary"
                  size={control.sm}
                  busy={runningKind() === "daily"}
                  disabled={!props.status?.available || Boolean(runningKind())}
                  onPress={() => void triggerDream("daily")}
                />
                <Button
                  label={uiText("knowledgeRunDeep")}
                  icon="play"
                  tone="plain"
                  size={control.sm}
                  busy={runningKind() === "deep"}
                  disabled={!props.status?.available || Boolean(runningKind())}
                  onPress={() => void triggerDream("deep")}
                />
              </If>
              <If when={host.can("knowledge.sync")}>
                <Button
                  label={uiText("knowledgeSyncGit")}
                  icon="refresh"
                  tone="plain"
                  size={control.sm}
                  busy={syncing()}
                  onPress={() => void syncGit()}
                />
              </If>
            </View>
          </View>

          <View style={{ ...row, flexWrap: "wrap", gap: space[12] }}>
            <SummaryTile
              label={uiText("knowledgeCheckpointLabel")}
              value={
                props.status?.gitCheckpoint !== null &&
                props.status?.gitCheckpoint !== undefined
                  ? uiText("knowledgeCheckpointSeq", {
                      seq: props.status.gitCheckpoint,
                    })
                  : uiText("knowledgeCheckpointNone")
              }
              mono
            />
            <SummaryTile
              label={text("captain")}
              value={
                props.status?.available
                  ? uiText("knowledgeModelReady")
                  : uiText("knowledgeModelMissingBadge")
              }
              tone={props.status?.available ? "green" : "warning"}
            />
          </View>

          <If when={(props.status?.schedules.length ?? 0) > 0}>
            <View style={{ ...row, flexWrap: "wrap", gap: space[12] }}>
              <Each
                of={props.status?.schedules ?? []}
                key={(item) => item.kind}
              >
                {(item) => (
                  <View
                    style={{
                      flex: 1,
                      minWidth: cardMinWidth,
                      padding: space[12],
                      gap: space[8],
                      borderWidth: 1,
                      borderColor: c().border,
                      backgroundColor: c().surface,
                    }}
                  >
                    <View style={{ ...row, gap: space[8] }}>
                      <Label
                        variant="small"
                        weight={weight.strong}
                        style={{ flex: 1 }}
                      >
                        {dreamKindLabel(item().kind)}
                      </Label>
                      <Badge
                        label={
                          item().enabled
                            ? uiText("knowledgeScheduleEnabled")
                            : uiText("knowledgeScheduleDisabled")
                        }
                        tone={item().enabled ? "green" : "neutral"}
                        size="caption"
                      />
                      <If when={host.can("knowledge.configure")}>
                        <ToggleSwitch
                          label={dreamKindLabel(item().kind)}
                          checked={item().enabled}
                          compact
                          disabled={Boolean(togglingKind())}
                          onChange={(checked) =>
                            void toggleSchedule(item(), checked)
                          }
                        />
                      </If>
                    </View>
                    <Label variant="caption" tone="ink">
                      {scheduleFor(item().schedule, item().timezone)}
                    </Label>
                    <Label variant="caption" tone="muted" mono>
                      {`${uiText("knowledgeNextDue")}: ${formatKnowledgeDate(item().nextDueAt)}`}
                    </Label>
                    <Label variant="caption" tone="muted" mono>
                      {`${uiText("knowledgeLastSequence")}: #${item().lastSequence}`}
                    </Label>
                    <If when={item().retryAfter}>
                      {(retryAt) => (
                        <Label variant="caption" tone="warningInk" mono>
                          {`${uiText("knowledgeRetryAfter")}: ${formatKnowledgeDate(retryAt())}`}
                        </Label>
                      )}
                    </If>
                    <If when={host.can("knowledge.configure")}>
                      <View style={{ ...row, justifyContent: "flex-end" }}>
                        <Button
                          label={uiText("knowledgeConfigureSchedule")}
                          icon="sliders"
                          tone="plain"
                          size={control.sm}
                          onPress={() => editingSchedule.set(item())}
                        />
                      </View>
                    </If>
                  </View>
                )}
              </Each>
            </View>
          </If>

          <View style={{ gap: space[8] }}>
            <Caption text={uiText("knowledgeRecentRuns")} />
            <If
              when={(props.status?.runs.length ?? 0) > 0}
              else={
                <View
                  style={{
                    padding: space[12],
                    borderWidth: 1,
                    borderColor: c().border,
                    backgroundColor: c().surface,
                  }}
                >
                  <Label variant="caption" tone="muted">
                    {uiText("knowledgeNoRuns")}
                  </Label>
                </View>
              }
            >
              <Each of={props.status?.runs ?? []} key={(run) => run.id}>
                {(run) => <DreamRunCard run={run()} />}
              </Each>
            </If>
          </View>
        </View>

        <View
          style={{
            gap: space[12],
            paddingTop: space[12],
            borderTopWidth: 1,
            borderColor: c().border,
          }}
        >
          <View
            style={{
              ...row,
              flexWrap: "wrap",
              justifyContent: "space-between",
              gap: space[8],
            }}
          >
            <Caption text={uiText("knowledgeRetroSection")} />
            <View style={{ ...row, gap: space[8] }}>
              <Segmented
                options={[
                  {
                    value: "7" as const,
                    label: uiText("knowledgeRetroWindow7d"),
                  },
                  {
                    value: "30" as const,
                    label: uiText("knowledgeRetroWindow30d"),
                  },
                ]}
                value={windowDays()}
                onChange={windowDays.set}
              />
              <Button
                label={uiText("knowledgeRefresh")}
                icon="refresh"
                iconOnly
                tone="ghost"
                size={control.sm}
                onPress={() => retroTick.update((n) => n + 1)}
              />
            </View>
          </View>

          <If when={retroError()}>
            {(message) => (
              <Callout tone="danger" icon="warning" title={message()} />
            )}
          </If>

          <If when={retroLoading() && !retro()}>
            <Label variant="small" tone="muted">
              {uiText("loadingEllipsis")}
            </Label>
          </If>

          <If when={retro()}>
            {(data) => (
              <If
                when={hasRetroActivity()}
                else={
                  <View
                    style={{
                      padding: space[16],
                      borderWidth: 1,
                      borderColor: c().border,
                      backgroundColor: c().surface,
                    }}
                  >
                    <Label variant="small" tone="muted">
                      {uiText("knowledgeRetroNoData")}
                    </Label>
                  </View>
                }
              >
                <View style={{ ...row, flexWrap: "wrap", gap: space[12] }}>
                  <SummaryTile
                    label={uiText("knowledgeRetroRunsCard")}
                    value={String(totalRuns())}
                    detail={uiText("knowledgeRetroStrictResumes", {
                      count: totalStrictResumes(),
                    })}
                    mono
                  />
                  <SummaryTile
                    label={uiText("knowledgeRetroRepeatCard")}
                    value={String(data().repeatExecutions)}
                    tone={data().repeatExecutions > 0 ? "warning" : undefined}
                    mono
                  />
                  <SummaryTile
                    label={uiText("knowledgeRetroQuestionsCard")}
                    value={String(data().answeredTaskQuestions)}
                    mono
                  />
                </View>

                <If when={data().runs.length > 0}>
                  <View style={{ ...row, flexWrap: "wrap", gap: space[8] }}>
                    <Each of={data().runs} key={(entry) => entry.status}>
                      {(entry) => (
                        <Badge
                          label={`${entry().status}: ${entry().runs} (${entry().strictResumes} strict)`}
                          tone={
                            entry().status === "completed"
                              ? "green"
                              : entry().status === "failed"
                                ? "red"
                                : "neutral"
                          }
                          variant="outline"
                          size="caption"
                        />
                      )}
                    </Each>
                  </View>
                </If>

                <View
                  style={{
                    ...row,
                    flexWrap: "wrap",
                    gap: space[12],
                    alignItems: "flex-start",
                  }}
                >
                  <View
                    style={{
                      flex: 1,
                      minWidth: cardMinWidth,
                      padding: space[12],
                      gap: space[8],
                      borderWidth: 1,
                      borderColor: c().border,
                      backgroundColor: c().surface,
                    }}
                  >
                    <Caption text={uiText("knowledgeRetroFailures")} />
                    <If
                      when={data().failures.length > 0}
                      else={
                        <Label variant="caption" tone="muted">
                          {uiText("knowledgeRetroNoFailures")}
                        </Label>
                      }
                    >
                      <Each of={data().failures} key={(entry) => entry.code}>
                        {(entry) => (
                          <View
                            style={{
                              ...row,
                              justifyContent: "space-between",
                              gap: space[8],
                            }}
                          >
                            <Label variant="caption" mono style={{ flex: 1 }}>
                              {entry().code}
                            </Label>
                            <Badge
                              label={String(entry().count)}
                              tone="red"
                              size="caption"
                            />
                          </View>
                        )}
                      </Each>
                    </If>
                  </View>

                  <View
                    style={{
                      flex: 1,
                      minWidth: cardMinWidth,
                      padding: space[12],
                      gap: space[8],
                      borderWidth: 1,
                      borderColor: c().border,
                      backgroundColor: c().surface,
                    }}
                  >
                    <Caption text={uiText("knowledgeRetroFirstChecks")} />
                    <If
                      when={data().firstChecks.length > 0}
                      else={
                        <Label variant="caption" tone="muted">
                          {uiText("knowledgeRetroNoChecks")}
                        </Label>
                      }
                    >
                      <Each of={data().firstChecks} key={(entry) => entry.kind}>
                        {(entry) => (
                          <View
                            style={{
                              ...row,
                              justifyContent: "space-between",
                              gap: space[8],
                            }}
                          >
                            <Label variant="caption" mono style={{ flex: 1 }}>
                              {entry().kind}
                            </Label>
                            <Label variant="caption" tone="mutedInk" mono>
                              {uiText("knowledgeRetroPassRate", {
                                passed: entry().passed,
                                observed: entry().observed,
                              })}
                            </Label>
                          </View>
                        )}
                      </Each>
                    </If>
                  </View>
                </View>

                <View
                  style={{
                    padding: space[12],
                    gap: space[8],
                    borderWidth: 1,
                    borderColor: c().border,
                    backgroundColor: c().surface,
                  }}
                >
                  <Caption text={uiText("knowledgeRetroRunnerOps")} />
                  <If
                    when={data().runnerOperations.length > 0}
                    else={
                      <Label variant="caption" tone="muted">
                        {uiText("knowledgeRetroNoRunnerOps")}
                      </Label>
                    }
                  >
                    <Each
                      of={data().runnerOperations}
                      key={(entry) =>
                        `${entry.crewId}:${entry.action}:${entry.state}`
                      }
                    >
                      {(entry) => (
                        <View
                          style={{
                            ...row,
                            justifyContent: "space-between",
                            gap: space[8],
                          }}
                        >
                          <Label variant="caption" mono style={{ flex: 1 }}>
                            {`${entry().crewId} · ${entry().action}`}
                          </Label>
                          <Badge
                            label={`${entry().state}: ${entry().count}`}
                            tone={
                              entry().state === "confirmed"
                                ? "green"
                                : entry().state === "rejected"
                                  ? "red"
                                  : "warning"
                            }
                            size="caption"
                          />
                        </View>
                      )}
                    </Each>
                  </If>
                </View>
              </If>
            )}
          </If>
        </View>
      </View>

      <If when={editingSchedule()}>
        {(schedule) => (
          <DreamScheduleModal
            projectId={props.projectId}
            schedule={schedule()}
            phone={props.phone}
            onSaved={() => {
              editingSchedule.set(undefined);
              props.onStatusChanged();
            }}
            onClose={() => editingSchedule.set(undefined)}
          />
        )}
      </If>
    </SmoothScroll>
  );
}

function DreamRunCard(props: { run: DreamRun }) {
  const c = colors();
  const run = () => props.run;
  const stateMeta = () => {
    switch (run().state) {
      case "running":
        return {
          label: uiText("knowledgeRunStateRunning"),
          tone: "blue" as const,
        };
      case "completed":
        return {
          label: uiText("knowledgeRunStateCompleted"),
          tone: "green" as const,
        };
      case "failed":
        return {
          label: uiText("knowledgeRunStateFailed"),
          tone: "red" as const,
        };
    }
  };
  return (
    <View
      style={{
        padding: space[12],
        gap: space[8],
        borderWidth: 1,
        borderColor: run().state === "failed" ? c().red : c().border,
        backgroundColor: c().surface,
      }}
    >
      <View style={{ ...row, flexWrap: "wrap", gap: space[8] }}>
        <Badge
          label={stateMeta().label}
          tone={stateMeta().tone}
          size="caption"
        />
        <Badge
          label={dreamKindLabel(run().kind)}
          variant="outline"
          size="caption"
        />
        <Label variant="caption" tone="muted" mono>
          {uiText("knowledgeRunRange", {
            from: run().fromSequence,
            through: run().throughSequence,
          })}
        </Label>
        <If when={run().hasMore}>
          <Badge
            label={uiText("knowledgeRunHasMore")}
            tone="warning"
            size="caption"
          />
        </If>
        <View style={{ flex: 1 }} />
        <Label variant="caption" tone="muted">
          {formatKnowledgeDate(run().startedAt)}
        </Label>
      </View>
      <If when={run().error}>
        {(message) => (
          <Label variant="caption" tone="red" mono>
            {message()}
          </Label>
        )}
      </If>
      <If when={run().report}>
        {(report) => (
          <View
            style={{
              padding: space[8],
              borderWidth: 1,
              borderColor: c().border,
              backgroundColor: c().canvas,
            }}
          >
            <Markdown value={report()} dense />
          </View>
        )}
      </If>
    </View>
  );
}

function SummaryTile(props: {
  label: string;
  value: string;
  detail?: string;
  mono?: boolean;
  tone?: "green" | "warning";
}) {
  const c = colors();
  return (
    <View
      style={{
        flex: 1,
        minWidth: cardMinWidth,
        padding: space[12],
        gap: space[4],
        borderWidth: 1,
        borderColor: c().border,
        backgroundColor: c().surface,
      }}
    >
      <Label variant="caption" tone="muted">
        {props.label}
      </Label>
      <Label
        variant="subtitle"
        weight={weight.strong}
        mono={props.mono}
        tone={
          props.tone === "green"
            ? "green"
            : props.tone === "warning"
              ? "warningInk"
              : "ink"
        }
      >
        {props.value}
      </Label>
      <If when={props.detail}>
        {(text) => (
          <Label variant="caption" tone="muted">
            {text()}
          </Label>
        )}
      </If>
    </View>
  );
}
