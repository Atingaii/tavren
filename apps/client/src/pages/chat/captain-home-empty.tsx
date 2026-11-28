import type { ProjectResults } from "@eta/client-contracts";
import type { JSX, Signal } from "nsh";
import type { IconName } from "../../components/icons";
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
  shadow,
  space,
  weight,
} from "../../components/tokens";
import { uiText } from "../../i18n";
import { CaptainFace } from "../../navigation/captain";
import { useHost } from "../../services/host";
import { problemText } from "../../services/problem-text";
import { Callout, MonoChip } from "../../ui";
import { createRuntimeListing, reachable } from "../settings/runtimes/listing";
import { captainReadiness } from "./captain-readiness";
import { captainLiveCounts } from "./captain-strip";

const columnMaxWidth = 664;
const focusCardWidth = 232;
const setupTextMinWidth = 184;
const modelPickerMinWidth = 180;

/**
 * Captain's landing keeps setup, active work, and quiet conversation in the same central column.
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
  const controlSize = () => (props.phone ? control.touch : control.md);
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

  const heading = () => {
    const state = readiness().phase;
    return uiText(
      state === "loading"
        ? "captainSubtitleLoading"
        : state === "needs_model"
          ? "captainSetupModelHeading"
          : state === "needs_project"
            ? "captainSetupProjectHeading"
            : hasLiveItems()
              ? "captainOverviewTitle"
              : "captainReadyTitle",
    );
  };
  const description = () => {
    const state = readiness().phase;
    return state === "ready" && hasLiveItems()
      ? undefined
      : uiText(
          state === "loading"
            ? "captainLoadingDescription"
            : state === "needs_model"
              ? "captainSetupModelSubtitle"
              : state === "needs_project"
                ? "captainSetupProjectSubtitle"
                : "captainReadyDescription",
        );
  };
  const decisionDetail = () =>
    [
      counts().pending > 0
        ? uiText("captainChipPending", { count: counts().pending })
        : undefined,
      counts().review > 0
        ? uiText("captainChipReview", { count: counts().review })
        : undefined,
      counts().blocked > 0
        ? uiText("captainChipBlocked", { count: counts().blocked })
        : undefined,
    ]
      .filter(Boolean)
      .join(" · ");

  return (
    <SmoothScroll
      style={grow}
      scrollbar={false}
      contentStyle={{
        flexGrow: 1,
        justifyContent: props.phone ? "flex-start" : "center",
        alignItems: "center",
        paddingHorizontal: props.phone ? space[16] : space[32],
        paddingVertical: props.phone ? space[24] : space[40],
      }}
    >
      <View
        testID="captain-home-empty"
        style={{
          width: "100%",
          maxWidth: columnMaxWidth,
          flexShrink: 0,
          gap: props.phone ? space[20] : space[24],
        }}
      >
        <View
          testID={
            readiness().phase === "loading"
              ? "captain-readiness-loading"
              : "captain-workspace-heading"
          }
          style={{ gap: space[12] }}
        >
          <View
            style={{
              ...row,
              flexWrap: "wrap",
              justifyContent: "space-between",
              gap: space[8],
            }}
          >
            <View
              style={{
                width: space[48],
                height: space[48],
                borderWidth: border.hair,
                borderColor: c().border,
                borderRadius: radius.lg,
                backgroundColor: c().surface,
                boxShadow: [shadow.float],
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <If
                when={readiness().phase === "loading"}
                else={<CaptainFace size={avatar.lg} />}
              >
                <Spinner size={icon.md} tone="muted" />
              </If>
            </View>
            <If when={readiness().phase === "ready"}>
              <View style={{ ...row, flexWrap: "wrap", gap: space[8] }}>
                <If when={readiness().captainModelShort}>
                  {(modelName) => <MonoChip text={modelName()} accent />}
                </If>
                <If when={projectSummary()}>
                  {(projectLabel) => <MonoChip text={projectLabel()} />}
                </If>
              </View>
            </If>
          </View>
          <View style={{ gap: space[4] }}>
            <Label
              variant={props.phone ? "title" : "display"}
              weight={weight.strong}
            >
              {heading()}
            </Label>
            <If when={description()}>
              {(detail) => (
                <Label variant="body" tone="mutedInk">
                  {detail()}
                </Label>
              )}
            </If>
          </View>
        </View>

        <If when={readiness().phase === "ready"}>
          <If when={hasLiveItems()}>
            <View
              style={{
                ...row,
                flexWrap: "wrap",
                alignItems: "stretch",
                gap: space[8],
              }}
            >
              <If when={decisionTotal() > 0}>
                <FocusCard
                  accent={counts().blocked > 0 ? "red" : "warning"}
                  title={uiText("captainAttentionNow")}
                  detail={decisionDetail()}
                  onPress={() =>
                    props.onOpenSection(
                      counts().pending > 0 ? "pending" : "activity",
                    )
                  }
                />
              </If>
              <If when={counts().active > 0}>
                <FocusCard
                  accent="blue"
                  title={uiText("captainActiveWork")}
                  detail={uiText("captainChipActive", {
                    count: counts().active,
                  })}
                  onPress={() => props.onOpenSection("activity")}
                />
              </If>
            </View>
          </If>
          <If when={props.onRequirements || props.onAllTasks}>
            <View style={{ ...row, flexWrap: "wrap", gap: space[8] }}>
              <If when={props.onRequirements}>
                <Button
                  label={uiText("captainOpenRequirements")}
                  icon="requirements"
                  tone="plain"
                  size={controlSize()}
                  onPress={() => props.onRequirements?.()}
                />
              </If>
              <If when={props.onAllTasks}>
                <Button
                  label={uiText("captainOpenTasks")}
                  icon="tasks"
                  tone="plain"
                  size={controlSize()}
                  onPress={() => props.onAllTasks?.()}
                />
              </If>
            </View>
          </If>
        </If>

        <If
          when={
            readiness().phase === "needs_model" ||
            readiness().phase === "needs_project"
          }
        >
          <View style={{ gap: space[12] }}>
            <View
              testID="captain-setup-checklist"
              style={{
                borderWidth: border.hair,
                borderColor: c().border,
                borderRadius: radius.lg,
                overflow: "hidden",
                backgroundColor: c().canvas,
                boxShadow: [shadow.float],
              }}
            >
              <SetupRow
                icon="plugsConnected"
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
                action={
                  <If
                    when={
                      !readiness().modelReady &&
                      !readiness().hasAvailableModels &&
                      props.onModelServices
                    }
                  >
                    <Button
                      label={uiText("captainOpenModelServices")}
                      tone="primary"
                      size={controlSize()}
                      onPress={() => props.onModelServices?.()}
                    />
                  </If>
                }
              >
                <If
                  when={
                    !readiness().modelReady && readiness().hasAvailableModels
                  }
                >
                  <View
                    style={{
                      ...row,
                      flexWrap: "wrap",
                      gap: space[8],
                      marginTop: space[12],
                    }}
                  >
                    <View style={{ flex: 1, minWidth: modelPickerMinWidth }}>
                      <ModelSelect
                        value={props.model()}
                        onChange={props.model.set}
                        triggerStyle={{ height: controlSize() }}
                      />
                    </View>
                    <Button
                      label={uiText("saveModel")}
                      tone="primary"
                      size={controlSize()}
                      disabled={!props.model() || savingModel()}
                      busy={savingModel()}
                      onPress={() => void saveCaptainModel()}
                    />
                    <If when={props.onModelServices}>
                      <Button
                        label={uiText("captainOpenModelServices")}
                        tone="ghost"
                        size={controlSize()}
                        onPress={() => props.onModelServices?.()}
                      />
                    </If>
                  </View>
                </If>
              </SetupRow>
              <SetupRow
                divided
                icon="folder"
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
                action={
                  <If when={!readiness().projectReady}>
                    <If
                      when={host.can("projects.create")}
                      else={
                        <If when={props.onRequirements}>
                          <Button
                            label={uiText("captainOpenRequirements")}
                            icon="requirements"
                            tone="plain"
                            size={controlSize()}
                            onPress={() => props.onRequirements?.()}
                          />
                        </If>
                      }
                    >
                      <If when={!addingProject()}>
                        <Button
                          label={uiText("captainAddProject")}
                          icon="plus"
                          tone={readiness().modelReady ? "primary" : "plain"}
                          size={controlSize()}
                          onPress={() => {
                            projectError.set("");
                            addingProject.set(true);
                          }}
                        />
                      </If>
                    </If>
                  </If>
                }
              >
                <If when={addingProject() && !readiness().projectReady}>
                  <View
                    style={{
                      gap: space[8],
                      marginTop: space[12],
                      padding: space[12],
                      borderRadius: radius.md,
                      borderWidth: border.hair,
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
                      placeholder={uiText("requirementProjectPathPlaceholder")}
                      value={projectPath()}
                      onChange={projectPath.set}
                      compact={!props.phone}
                    />
                    <Field
                      label={uiText("name")}
                      placeholder={uiText("requirementProjectNamePlaceholder")}
                      value={projectName()}
                      onChange={projectName.set}
                      compact={!props.phone}
                    />
                    <View
                      style={{
                        ...row,
                        flexWrap: "wrap",
                        justifyContent: "flex-end",
                        gap: space[8],
                      }}
                    >
                      <Button
                        label={uiText("cancel")}
                        tone="ghost"
                        size={controlSize()}
                        onPress={() => {
                          projectError.set("");
                          addingProject.set(false);
                        }}
                      />
                      <Button
                        label={uiText("requirementCreateProject")}
                        tone="primary"
                        size={controlSize()}
                        busy={creatingProject()}
                        disabled={!projectPath().trim() || creatingProject()}
                        onPress={() => void createProject()}
                      />
                    </View>
                  </View>
                </If>
              </SetupRow>
            </View>
            <If when={readiness().phase === "needs_project"}>
              <Label variant="small" tone="mutedInk">
                {uiText("captainProjectOptionalChatNote")}
              </Label>
            </If>
            <If when={detectedNativeRuntimes().length > 0}>
              <View style={{ ...row, alignItems: "flex-start", gap: space[8] }}>
                <View style={{ paddingTop: space[4] }}>
                  <StatusDot color={c().green} />
                </View>
                <View style={{ flex: 1, minWidth: 0, gap: space[2] }}>
                  <Label variant="small" weight={weight.strong}>
                    {uiText("captainNativeRuntimesReady", {
                      runtimes: detectedNativeRuntimes().join(", "),
                    })}
                  </Label>
                  <Label variant="small" tone="mutedInk">
                    {uiText("captainNativeRuntimesScopeNote")}
                  </Label>
                </View>
              </View>
            </If>
          </View>
        </If>
      </View>
    </SmoothScroll>
  );
}

function SetupRow(props: {
  icon: IconName;
  done: boolean;
  active: boolean;
  divided?: boolean;
  title: string;
  summary: string;
  action: JSX.Element;
  children: JSX.Element;
}) {
  const c = colors();
  return (
    <View
      style={{
        padding: space[16],
        borderTopWidth: props.divided ? border.hair : 0,
        borderColor: c().border,
      }}
    >
      <View
        style={{
          ...row,
          flexWrap: "wrap",
          justifyContent: "space-between",
          gap: space[12],
        }}
      >
        <View
          style={{
            ...row,
            flex: 1,
            alignItems: "flex-start",
            minWidth: setupTextMinWidth,
            gap: space[8],
          }}
        >
          <View
            style={{
              width: control.lg,
              height: control.lg,
              borderRadius: radius.md,
              alignItems: "center",
              justifyContent: "center",
              backgroundColor: props.done
                ? c().greenFill
                : props.active
                  ? c().blueFill
                  : c().surface,
              flexShrink: 0,
            }}
          >
            <Icon
              name={props.done ? "check" : props.icon}
              size={icon.md}
              tone={props.done ? "green" : props.active ? "blue" : "muted"}
            />
          </View>
          <View style={{ flex: 1, minWidth: 0, gap: space[2] }}>
            <Label variant="body" weight={weight.strong}>
              {props.title}
            </Label>
            <Label variant="small" tone="mutedInk">
              {props.summary}
            </Label>
          </View>
        </View>
        {props.action}
      </View>
      {props.children}
    </View>
  );
}

function FocusCard(props: {
  accent: "warning" | "red" | "blue";
  title: string;
  detail: string;
  onPress: () => void;
}) {
  const c = colors();
  const barColor = () => c()[props.accent];
  const textTone = () =>
    props.accent === "warning" ? "warningInk" : props.accent;
  return (
    <View
      role="button"
      accessibilityLabel={`${props.title} · ${props.detail}`}
      onPress={props.onPress}
      hoverStyle={{ borderColor: c().strong, backgroundColor: c().surface }}
      focusVisibleStyle={focusRing(c(), "inset")}
      style={{
        flexGrow: 1,
        flexBasis: focusCardWidth,
        gap: space[8],
        padding: space[16],
        borderWidth: border.hair,
        borderColor: c().border,
        borderRadius: radius.lg,
        backgroundColor: c().canvas,
        boxShadow: [shadow.float],
        cursor: "pointer",
      }}
    >
      <View style={{ ...row, gap: space[8], justifyContent: "space-between" }}>
        <StatusDot color={barColor()} />
        <Label
          variant="small"
          weight={weight.strong}
          style={{ flex: 1, minWidth: 0 }}
        >
          {props.title}
        </Label>
        <Icon name="right" size={icon.sm} tone="muted" />
      </View>
      <Label variant="small" tone={textTone()}>
        {props.detail}
      </Label>
    </View>
  );
}
