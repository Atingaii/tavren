import type { ProjectResults } from "@eta/client-contracts";
import type { JSX, Signal } from "nsh";
import type { CaptainStripTarget } from "./captain-strip";
import { signal, View } from "nsh";
import {
  Button,
  colors,
  Field,
  focusRing,
  grow,
  Icon,
  Label,
  row,
  SmoothScroll,
} from "../../components";
import { ModelSelect } from "../../components/model-select";
import { Spinner } from "../../components/spinner";
import { StatusDot } from "../../components/status-dot";
import { showToast } from "../../components/toast";
import {
  avatar,
  border,
  control,
  icon,
  radius,
  space,
  weight,
} from "../../components/tokens";
import { uiText } from "../../i18n";
import { CaptainFace } from "../../navigation/captain";
import { useHost } from "../../services/host";
import { problemText } from "../../services/problem-text";
import { Badge, Callout, MonoChip } from "../../ui";
import { createRuntimeListing, reachable } from "../settings/runtimes/listing";
import { captainReadiness } from "./captain-readiness";
import { captainLiveCounts } from "./captain-strip";

const columnMaxWidth = 760;
const modelPickerMinWidth = 180;

/**
 * Captain's empty workbench pane (left-aligned, top-anchored, hairline-structured).
 * - Unready: compact left-aligned actionable checklist rows without an oversized hero bubble.
 * - Ready with live items: high-density decision & active-work rows linked to the inspector pane.
 * - Ready & quiet: restrained operational prompt with inline quick jumps and real telemetry chips.
 */
export function CaptainHomeEmpty(props: {
  phone: boolean;
  model: Signal<string>;
  onModelServices?: () => void;
  onOpenSection: (section: CaptainStripTarget) => void;
  onRequirements?: () => void;
  onAllTasks?: () => void;
}) {
  const host = useHost();
  const c = colors();
  const runtimes = createRuntimeListing();
  const readiness = () => captainReadiness(host);
  const counts = () => captainLiveCounts(host);
  const detectedNativeRuntimes = () => {
    const names = new Set<string>();
    for (const machine of runtimes.machines()) {
      if (!reachable(machine)) continue;
      for (const item of runtimes.runtimes(machine) ?? []) {
        if (item.status === "available") names.add(item.label);
      }
    }
    return [...names];
  };
  const savingModel = signal(false);
  const addingProject = signal(false);
  const projectPath = signal("");
  const projectName = signal("");
  const creatingProject = signal(false);
  const projectError = signal("");

  const hasLiveItems = () => {
    const n = counts();
    return n.pending + n.review + n.blocked + n.active > 0;
  };
  const decisionTotal = () =>
    counts().pending + counts().review + counts().blocked;

  const projectSummary = () => {
    const list = readiness().projects;
    if (list.length === 0) return "";
    if (list.length === 1) return list[0]!.name;
    if (list.length === 2) return `${list[0]!.name} · ${list[1]!.name}`;
    return uiText("captainProjectsReadyCount", { count: list.length });
  };

  async function saveCaptainModel() {
    const chosen = props.model().trim();
    if (!chosen || savingModel()) return;
    savingModel.set(true);
    try {
      await host.action(async () => {
        await host.call("captain", "setModel", { model: chosen });
        props.model.set("");
      });
    } finally {
      savingModel.set(false);
    }
  }

  async function createProject() {
    const trimmedPath = projectPath().trim();
    if (!trimmedPath || creatingProject()) return;
    creatingProject.set(true);
    projectError.set("");
    try {
      const created = await host.call<ProjectResults["create"]>(
        "projects",
        "create",
        {
          path: trimmedPath,
          ...(projectName().trim() ? { name: projectName().trim() } : {}),
        },
      );
      projectPath.set("");
      projectName.set("");
      addingProject.set(false);
      showToast({
        title: uiText("captainProjectAddedToast", {
          name: created.project.name,
        }),
      });
    } catch (problem) {
      projectError.set(problemText(problem));
    } finally {
      creatingProject.set(false);
    }
  }

  return (
    <SmoothScroll
      style={grow}
      scrollbar={false}
      contentStyle={{
        flexGrow: 1,
        justifyContent: "flex-start",
        alignItems: "flex-start",
        paddingHorizontal: props.phone ? space[16] : space[20],
        paddingVertical: space[16],
      }}
    >
      <View
        testID="captain-home-empty"
        style={{
          width: "100%",
          maxWidth: columnMaxWidth,
          gap: space[12],
        }}
      >
        <If
          when={readiness().phase === "loading"}
          else={
            <If
              when={readiness().phase !== "ready"}
              else={
                <If
                  when={hasLiveItems()}
                  else={
                    <View style={{ gap: space[12] }}>
                      <View
                        style={{
                          ...row,
                          flexWrap: "wrap",
                          gap: space[8],
                          paddingBottom: space[12],
                          borderBottomWidth: 1,
                          borderColor: c().border,
                        }}
                      >
                        <CaptainFace size={avatar.sm} />
                        <Label variant="body" weight={weight.strong}>
                          {uiText("captainReadyTitle")}
                        </Label>
                        <If when={readiness().captainModelShort}>
                          {(modelName) => (
                            <MonoChip text={modelName()} accent />
                          )}
                        </If>
                        <If when={projectSummary()}>
                          {(projectLabel) => <MonoChip text={projectLabel()} />}
                        </If>
                      </View>
                      <Label variant="small" tone="mutedInk">
                        {uiText("captainReadyDescription")}
                      </Label>
                      <If when={props.onRequirements || props.onAllTasks}>
                        <View
                          style={{
                            ...row,
                            flexWrap: "wrap",
                            gap: space[8],
                            paddingTop: space[4],
                          }}
                        >
                          <If when={props.onRequirements}>
                            <Button
                              label={uiText("captainOpenRequirements")}
                              icon="requirements"
                              tone="plain"
                              size={control.sm}
                              onPress={() => props.onRequirements?.()}
                            />
                          </If>
                          <If when={props.onAllTasks}>
                            <Button
                              label={uiText("captainOpenTasks")}
                              icon="tasks"
                              tone="plain"
                              size={control.sm}
                              onPress={() => props.onAllTasks?.()}
                            />
                          </If>
                        </View>
                      </If>
                    </View>
                  }
                >
                  <View style={{ gap: space[12] }}>
                    <View
                      style={{
                        ...row,
                        flexWrap: "wrap",
                        gap: space[8],
                        paddingBottom: space[8],
                        borderBottomWidth: 1,
                        borderColor: c().border,
                      }}
                    >
                      <CaptainFace size={avatar.sm} />
                      <Label variant="body" weight={weight.strong}>
                        {uiText("captainOverviewTitle")}
                      </Label>
                      <If when={readiness().captainModelShort}>
                        {(modelName) => <MonoChip text={modelName()} accent />}
                      </If>
                      <If when={projectSummary()}>
                        {(projectLabel) => <MonoChip text={projectLabel()} />}
                      </If>
                    </View>

                    <View
                      style={{
                        borderTopWidth: 1,
                        borderColor: c().border,
                      }}
                    >
                      <If when={decisionTotal() > 0}>
                        <FocusSummaryRow
                          accent={counts().blocked > 0 ? "red" : "warning"}
                          title={uiText("captainAttentionNow")}
                          detail={[
                            counts().pending > 0
                              ? uiText("captainChipPending", {
                                  count: counts().pending,
                                })
                              : undefined,
                            counts().review > 0
                              ? uiText("captainChipReview", {
                                  count: counts().review,
                                })
                              : undefined,
                            counts().blocked > 0
                              ? uiText("captainChipBlocked", {
                                  count: counts().blocked,
                                })
                              : undefined,
                          ]
                            .filter(Boolean)
                            .join(" · ")}
                          count={decisionTotal()}
                          onPress={() =>
                            props.onOpenSection(
                              counts().pending > 0 ? "pending" : "activity",
                            )
                          }
                        />
                      </If>
                      <If when={counts().active > 0}>
                        <FocusSummaryRow
                          accent="blue"
                          title={uiText("captainActiveWork")}
                          detail={uiText("captainChipActive", {
                            count: counts().active,
                          })}
                          count={counts().active}
                          onPress={() => props.onOpenSection("activity")}
                        />
                      </If>
                    </View>

                    <If when={props.onRequirements || props.onAllTasks}>
                      <View style={{ ...row, flexWrap: "wrap", gap: space[8] }}>
                        <If when={props.onRequirements}>
                          <Button
                            label={uiText("captainOpenRequirements")}
                            icon="requirements"
                            tone="plain"
                            size={control.sm}
                            onPress={() => props.onRequirements?.()}
                          />
                        </If>
                        <If when={props.onAllTasks}>
                          <Button
                            label={uiText("captainOpenTasks")}
                            icon="tasks"
                            tone="plain"
                            size={control.sm}
                            onPress={() => props.onAllTasks?.()}
                          />
                        </If>
                      </View>
                    </If>
                  </View>
                </If>
              }
            >
              <View testID="captain-setup-checklist" style={{ gap: space[8] }}>
                <View
                  style={{
                    gap: space[4],
                    paddingBottom: space[12],
                    borderBottomWidth: 1,
                    borderColor: c().border,
                  }}
                >
                  <View style={{ ...row, flexWrap: "wrap", gap: space[8] }}>
                    <CaptainFace size={avatar.sm} />
                    <Label variant="body" weight={weight.strong}>
                      {uiText(
                        readiness().phase === "needs_model"
                          ? "captainSetupModelHeading"
                          : "captainSetupProjectHeading",
                      )}
                    </Label>
                    <Badge
                      label={uiText("captainSetupBadge")}
                      tone="warning"
                      size="caption"
                    />
                  </View>
                  <Label variant="small" tone="muted">
                    {uiText(
                      readiness().phase === "needs_model"
                        ? "captainSetupModelSubtitle"
                        : "captainSetupProjectSubtitle",
                    )}
                  </Label>
                </View>

                <View>
                  <SetupRow
                    code="01"
                    done={readiness().modelReady}
                    active={!readiness().modelReady}
                    title={uiText("captainSetupStepModelTitle")}
                    summary={
                      readiness().modelReady
                        ? uiText("captainSetupStepModelDone", {
                            model: readiness().captainModelShort,
                          })
                        : readiness().modelStale
                          ? uiText("captainSetupStepModelStale", {
                              model: readiness().captainModelShort,
                            })
                          : readiness().hasAvailableModels
                            ? uiText("captainSetupStepModelPick")
                            : uiText("captainSetupStepModelNeedService")
                    }
                  >
                    <If when={!readiness().modelReady}>
                      <If
                        when={readiness().hasAvailableModels}
                        else={
                          <If when={props.onModelServices}>
                            <View style={{ alignItems: "flex-start" }}>
                              <Button
                                label={uiText("captainOpenModelServices")}
                                icon="plugsConnected"
                                tone="primary"
                                size={control.md}
                                onPress={() => props.onModelServices?.()}
                              />
                            </View>
                          </If>
                        }
                      >
                        <View style={{ gap: space[8] }}>
                          <View
                            style={{
                              ...row,
                              flexWrap: "wrap",
                              gap: space[8],
                            }}
                          >
                            <View
                              style={{ flex: 1, minWidth: modelPickerMinWidth }}
                            >
                              <ModelSelect
                                value={props.model()}
                                onChange={props.model.set}
                              />
                            </View>
                            <Button
                              label={uiText("saveModel")}
                              tone="primary"
                              size={control.md}
                              disabled={!props.model() || savingModel()}
                              busy={savingModel()}
                              onPress={() => void saveCaptainModel()}
                            />
                          </View>
                          <If when={props.onModelServices}>
                            <View style={{ alignItems: "flex-start" }}>
                              <Button
                                label={uiText("captainOpenModelServices")}
                                tone="ghost"
                                size={control.sm}
                                onPress={() => props.onModelServices?.()}
                              />
                            </View>
                          </If>
                        </View>
                      </If>
                    </If>
                  </SetupRow>

                  <SetupRow
                    code="02"
                    done={readiness().projectReady}
                    active={readiness().modelReady && !readiness().projectReady}
                    title={uiText("captainSetupStepProjectTitle")}
                    summary={
                      readiness().projectReady
                        ? uiText("captainSetupStepProjectDone", {
                            value: projectSummary(),
                          })
                        : uiText("captainSetupStepProjectHint")
                    }
                  >
                    <If when={!readiness().projectReady}>
                      <If
                        when={host.can("projects.create")}
                        else={
                          <If when={props.onRequirements}>
                            <View style={{ alignItems: "flex-start" }}>
                              <Button
                                label={uiText("captainOpenRequirements")}
                                icon="requirements"
                                tone="plain"
                                size={control.md}
                                onPress={() => props.onRequirements?.()}
                              />
                            </View>
                          </If>
                        }
                      >
                        <If
                          when={addingProject()}
                          else={
                            <View style={{ alignItems: "flex-start" }}>
                              <Button
                                label={uiText("captainAddProject")}
                                icon="plus"
                                tone={
                                  readiness().modelReady ? "primary" : "plain"
                                }
                                size={control.md}
                                onPress={() => {
                                  projectError.set("");
                                  addingProject.set(true);
                                }}
                              />
                            </View>
                          }
                        >
                          <View
                            style={{
                              gap: space[8],
                              padding: space[12],
                              borderRadius: radius.sm,
                              borderWidth: 1,
                              borderColor: c().border,
                              backgroundColor: c().surface,
                            }}
                          >
                            <If when={projectError()}>
                              {(message) => (
                                <Callout
                                  tone="danger"
                                  icon="warning"
                                  title={message()}
                                />
                              )}
                            </If>
                            <Field
                              label={uiText("directoryPath")}
                              placeholder={uiText(
                                "requirementProjectPathPlaceholder",
                              )}
                              value={projectPath()}
                              onChange={projectPath.set}
                              compact
                            />
                            <Field
                              label={uiText("name")}
                              placeholder={uiText(
                                "requirementProjectNamePlaceholder",
                              )}
                              value={projectName()}
                              onChange={projectName.set}
                              compact
                            />
                            <View
                              style={{
                                ...row,
                                justifyContent: "flex-end",
                                gap: space[8],
                              }}
                            >
                              <Button
                                label={uiText("cancel")}
                                tone="ghost"
                                size={control.sm}
                                onPress={() => {
                                  projectError.set("");
                                  addingProject.set(false);
                                }}
                              />
                              <Button
                                label={uiText("requirementCreateProject")}
                                tone="primary"
                                size={control.sm}
                                busy={creatingProject()}
                                disabled={
                                  !projectPath().trim() || creatingProject()
                                }
                                onPress={() => void createProject()}
                              />
                            </View>
                          </View>
                        </If>
                      </If>
                    </If>
                  </SetupRow>
                </View>

                <If when={readiness().phase === "needs_project"}>
                  <Label variant="caption" tone="muted">
                    {uiText("captainProjectOptionalChatNote")}
                  </Label>
                </If>
                <If when={detectedNativeRuntimes().length > 0}>
                  <View
                    style={{
                      gap: space[4],
                      paddingVertical: space[8],
                      paddingHorizontal: space[12],
                      borderLeftWidth: border.thick,
                      borderLeftColor: c().green,
                      borderWidth: 1,
                      borderColor: c().border,
                      backgroundColor: c().surface,
                    }}
                  >
                    <View style={{ ...row, flexWrap: "wrap", gap: space[8] }}>
                      <StatusDot color={c().green} />
                      <Label
                        variant="small"
                        weight={weight.strong}
                        style={{ flexShrink: 1, minWidth: 0 }}
                      >
                        {uiText("captainNativeRuntimesReady", {
                          runtimes: detectedNativeRuntimes().join(", "),
                        })}
                      </Label>
                    </View>
                    <Label variant="caption" tone="muted">
                      {uiText("captainNativeRuntimesScopeNote")}
                    </Label>
                  </View>
                </If>
              </View>
            </If>
          }
        >
          <View
            testID="captain-readiness-loading"
            style={{
              ...row,
              gap: space[12],
              paddingVertical: space[12],
              borderBottomWidth: 1,
              borderColor: c().border,
            }}
          >
            <Spinner size={icon.md} tone="muted" />
            <View style={{ flex: 1, minWidth: 0, gap: space[2] }}>
              <Label variant="small" weight={weight.strong}>
                {uiText("captainSubtitleLoading")}
              </Label>
              <Label variant="caption" tone="muted">
                {uiText("captainLoadingDescription")}
              </Label>
            </View>
          </View>
        </If>
      </View>
    </SmoothScroll>
  );
}

function SetupRow(props: {
  code: string;
  done: boolean;
  active: boolean;
  title: string;
  summary: string;
  children?: JSX.Element;
}) {
  const c = colors();
  return (
    <View
      style={{
        gap: space[8],
        paddingVertical: space[12],
        paddingLeft: props.active ? space[12] - border.thick : 0,
        borderLeftWidth: props.active ? border.thick : 0,
        borderLeftColor: props.active ? c().blue : "transparent",
        borderBottomWidth: 1,
        borderColor: c().border,
      }}
    >
      <View style={{ ...row, alignItems: "flex-start", gap: space[8] }}>
        <View
          style={{
            width: control.sm,
            height: control.sm,
            borderRadius: radius.sm,
            alignItems: "center",
            justifyContent: "center",
            borderWidth: 1,
            borderColor: props.done
              ? c().green
              : props.active
                ? c().blue
                : c().border,
            backgroundColor: props.done
              ? c().greenFill
              : props.active
                ? c().blueFill
                : c().surface,
            flexShrink: 0,
          }}
        >
          <If
            when={props.done}
            else={
              <Label
                variant="caption"
                tone={props.active ? "blue" : "muted"}
                weight={weight.strong}
                mono
              >
                {props.code}
              </Label>
            }
          >
            <Icon name="check" size={icon.sm} tone="green" />
          </If>
        </View>
        <View style={{ flex: 1, minWidth: 0, gap: space[2] }}>
          <Label
            variant="small"
            weight={weight.strong}
            tone={props.done ? "mutedInk" : "ink"}
          >
            {props.title}
          </Label>
          <Label variant="caption" tone="muted">
            {props.summary}
          </Label>
        </View>
      </View>
      <If when={props.children}>
        <View style={{ paddingLeft: control.sm + space[8] }}>
          {props.children}
        </View>
      </If>
    </View>
  );
}

function FocusSummaryRow(props: {
  accent: "warning" | "red" | "blue";
  title: string;
  detail: string;
  count: number;
  onPress: () => void;
}) {
  const c = colors();
  const barColor = () =>
    props.accent === "red"
      ? c().red
      : props.accent === "warning"
        ? c().warning
        : c().blue;
  const textTone = () =>
    props.accent === "red"
      ? ("red" as const)
      : props.accent === "warning"
        ? ("warningInk" as const)
        : ("blue" as const);
  return (
    <View
      role="button"
      accessibilityLabel={`${props.title} · ${props.detail}`}
      onPress={props.onPress}
      hoverStyle={{ backgroundColor: c().selected }}
      focusVisibleStyle={focusRing(c(), "inset")}
      style={{
        ...row,
        gap: space[8],
        paddingLeft: space[12] - border.thick,
        paddingRight: space[12],
        paddingVertical: space[12],
        borderLeftWidth: border.thick,
        borderLeftColor: barColor(),
        borderBottomWidth: 1,
        borderColor: c().border,
        backgroundColor: c().surface,
        cursor: "pointer",
      }}
    >
      <StatusDot color={barColor()} />
      <View style={{ flex: 1, minWidth: 0, gap: space[2] }}>
        <Label variant="small" weight={weight.strong} lines={1}>
          {props.title}
        </Label>
        <Label variant="caption" tone={textTone()} lines={1}>
          {props.detail}
        </Label>
      </View>
      <Label variant="caption" tone={textTone()} weight={weight.strong} mono>
        {String(props.count)}
      </Label>
      <Icon name="right" size={icon.sm} tone="muted" />
    </View>
  );
}
