import type {
  ArtifactView,
  BoardTaskView,
  CaptainAssignmentStatus,
  CaptainAssignmentView,
  CaptainOperationView,
  InteractionView,
} from "@eta/client-contracts";
import type { JSX, Signal } from "nsh";
import type { Layout } from "../../components";
import { signal, View } from "nsh";
import {
  Button,
  Caption,
  colors,
  focusRing,
  grow,
  Icon,
  Label,
  row,
  SmoothScroll,
} from "../../components";
import { AgentFace } from "../../components/agent-face";
import { ModelSelect } from "../../components/model-select";
import { StatusDot } from "../../components/status-dot";
import {
  avatar,
  border,
  control,
  icon,
  space,
  weight,
} from "../../components/tokens";
import { uiText, useText } from "../../i18n";
import { relativeTime, useHost } from "../../services/host";
import { Badge, Callout } from "../../ui";
import { ownerLine } from "../tasks/creator";
import { taskTime } from "../tasks/facts";
import { isActiveRunStatus } from "../tasks/run-log";
import { statusName, TaskGlyph, taskNeedsAttention } from "../tasks/status";
import { Proposal } from "./approvals";
import { captainReadiness } from "./captain-readiness";
import { QuestionDialog } from "./pending";

const assignmentStatusKeys: Record<
  CaptainAssignmentStatus,
  Parameters<typeof uiText>[0]
> = {
  dispatched: "captainAssignmentStatusDispatched",
  working: "captainAssignmentStatusWorking",
  completed: "captainAssignmentStatusCompleted",
  failed: "captainAssignmentStatusFailed",
  blocked: "captainAssignmentStatusBlocked",
  cancelled: "captainAssignmentStatusCancelled",
};

const assignmentTones: Record<
  CaptainAssignmentStatus,
  "blue" | "green" | "red" | "warning" | "neutral"
> = {
  dispatched: "blue",
  working: "blue",
  completed: "green",
  failed: "red",
  blocked: "warning",
  cancelled: "neutral",
};

/**
 * Captain's default Activity & Pending workbench panel.
 * Every list and counter is backed by real host targets (`captain`, `inbox`, `tasks`, `artifacts`).
 */
export function CaptainActivityPanel(props: {
  layout: Layout;
  model: Signal<string>;
  onTask: (id: string) => void;
  onOpenFullTask?: (id: string) => void;
  onConversation?: (id: string) => void;
  onArtifact: (artifact: ArtifactView, version?: number) => void;
  onViewAllTasks: () => void;
  onRequirements?: (id?: string) => void;
  onModelServices?: () => void;
}) {
  const host = useHost();
  const c = colors();
  const phone = () => props.layout === "phone";
  const readiness = () => captainReadiness(host);
  const savingModel = signal(false);
  const modelOpen = signal(false);
  const expandedAssignments = signal<string[]>([]);
  const questionId = signal("");

  const questions = () => host.pending();
  const activeQuestion = () =>
    questions().find((item) => item.id === questionId());
  const proposals = () =>
    host
      .list<CaptainOperationView>("captain", "operations")
      .filter((op) => op.requiresApproval && op.status === "pending");

  const tasks = () => host.tasks().filter((item) => !item.archivedAt);
  const attentionTasks = () =>
    tasks()
      .filter((item) => taskNeedsAttention(item) || item.runStatus === "failed")
      .sort((a, b) => b.updatedAt - a.updatedAt);

  const activeTasks = () =>
    tasks()
      .filter(
        (item) =>
          item.status === "in_progress" ||
          (item.runStatus !== null && isActiveRunStatus(item.runStatus)),
      )
      .sort((a, b) => b.updatedAt - a.updatedAt);

  const activeAssignments = () =>
    host
      .list<CaptainAssignmentView>("captain", "assignments")
      .filter(
        (item) =>
          item.status === "dispatched" ||
          item.status === "working" ||
          item.status === "blocked" ||
          item.status === "failed",
      )
      .sort((a, b) => b.updatedAt - a.updatedAt);

  // Retain done tasks AND in_review parent tasks (taskNeedsAttention excludes parent review tasks),
  // while excluding every task already surfaced in "Needs your decision".
  const deliverables = () => {
    const attentionIds = new Set(attentionTasks().map((item) => item.id));
    return tasks()
      .filter(
        (item) =>
          (item.status === "done" || item.status === "in_review") &&
          !attentionIds.has(item.id),
      )
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, 5);
  };

  const recentArtifacts = () =>
    [...host.artifacts()].sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 4);

  const reviewRequirements = () =>
    host.requirements().filter((item) => item.status === "in_review");

  const attentionCount = () =>
    questions().length +
    proposals().length +
    attentionTasks().length +
    reviewRequirements().length;
  const activeCount = () => activeAssignments().length + activeTasks().length;
  const hasAnyLiveFeed = () =>
    attentionCount() > 0 ||
    activeCount() > 0 ||
    deliverables().length > 0 ||
    recentArtifacts().length > 0;
  const modelControlsExpanded = () =>
    modelOpen() ||
    (readiness().phase === "needs_model" && readiness().hasAvailableModels);

  function toggleAssignment(id: string) {
    expandedAssignments.update((ids) =>
      ids.includes(id) ? ids.filter((entry) => entry !== id) : [...ids, id],
    );
  }

  return (
    <View style={grow}>
      <SmoothScroll style={grow} scrollbar={false}>
        <If
          when={
            readiness().phase === "needs_model" ||
            readiness().phase === "needs_project"
          }
        >
          <View
            style={{
              padding: space[12],
              borderBottomWidth: 1,
              borderColor: c().border,
            }}
          >
            <Callout
              tone="warning"
              icon="warning"
              title={uiText(
                readiness().phase === "needs_model"
                  ? "captainSubtitleNeedsModel"
                  : "captainSubtitleNeedsProject",
              )}
              description={
                readiness().phase === "needs_model"
                  ? readiness().modelStale
                    ? uiText("captainSetupStepModelStale", {
                        model: readiness().captainModelShort,
                      })
                    : uiText(
                        readiness().hasAvailableModels
                          ? "captainSetupStepModelPick"
                          : "captainSetupStepModelNeedService",
                      )
                  : uiText("captainSetupStepProjectHint")
              }
              actions={
                readiness().phase === "needs_model" &&
                !readiness().hasAvailableModels &&
                props.onModelServices ? (
                  <Button
                    label={uiText("captainOpenModelServices")}
                    tone="plain"
                    size={control.sm}
                    onPress={() => props.onModelServices?.()}
                  />
                ) : undefined
              }
            />
          </View>
        </If>

        <If when={attentionCount() > 0}>
          <PanelSection
            label={uiText("captainAttentionNow")}
            count={attentionCount()}
            accent="warning"
          >
            <Each of={questions()} key={(item) => item.id}>
              {(item) => (
                <QuestionItemRow
                  item={item()}
                  onPress={() => questionId.set(item().id)}
                />
              )}
            </Each>
            <Each of={proposals()} key={(op) => op.id}>
              {(op) => (
                <View
                  style={{
                    paddingHorizontal: space[12],
                    paddingVertical: space[8],
                    borderBottomWidth: 1,
                    borderColor: c().border,
                  }}
                >
                  <Proposal operation={op()} />
                </View>
              )}
            </Each>
            <Each of={attentionTasks()} key={(task) => task.id}>
              {(task) => (
                <CaptainTaskRow
                  task={task()}
                  highlight={task().runStatus === "failed" ? "red" : "warning"}
                  onPress={() => props.onTask(task().id)}
                  onOpenFull={
                    props.onOpenFullTask
                      ? () => props.onOpenFullTask?.(task().id)
                      : undefined
                  }
                />
              )}
            </Each>
            <Each of={reviewRequirements()} key={(req) => req.id}>
              {(req) => (
                <View
                  role="button"
                  accessibilityLabel={`REQ-${req().number} ${req().title}`}
                  onPress={() => props.onRequirements?.(req().id)}
                  hoverStyle={{ backgroundColor: c().selected }}
                  focusVisibleStyle={focusRing(c(), "inset")}
                  style={{
                    ...row,
                    gap: space[8],
                    paddingLeft: space[12] - border.thick,
                    paddingRight: space[12],
                    paddingVertical: space[8],
                    borderLeftWidth: border.thick,
                    borderLeftColor: c().warning,
                    borderBottomWidth: 1,
                    borderBottomColor: c().border,
                    cursor: "pointer",
                  }}
                >
                  <Icon name="requirements" size={icon.sm} tone="warningInk" />
                  <View style={{ flex: 1, minWidth: 0, gap: space[2] }}>
                    <View style={{ ...row, gap: space[4] }}>
                      <Label variant="caption" tone="muted" mono>
                        {uiText("requirementNumberTitle", {
                          number: req().number,
                        })}
                      </Label>
                      <Label variant="small" lines={1} style={{ flex: 1 }}>
                        {req().title}
                      </Label>
                    </View>
                    <Label variant="caption" tone="warningInk" lines={1}>
                      {[
                        uiText("requirementStatusInReview"),
                        uiText("requirementRevisionTag", {
                          version: req().currentRevision,
                        }),
                        uiText(
                          "requirementAcceptanceProgress",
                          req().acceptance,
                        ),
                      ].join(" · ")}
                    </Label>
                  </View>
                  <Icon name="right" size={icon.sm} tone="muted" />
                </View>
              )}
            </Each>
          </PanelSection>
        </If>

        <If when={activeCount() > 0}>
          <PanelSection
            label={uiText("captainActiveWork")}
            count={activeCount()}
            accent="blue"
            trailing={
              tasks().length > 0 ? (
                <View
                  role="button"
                  accessibilityLabel={uiText("tasksViewAll")}
                  onPress={props.onViewAllTasks}
                  hoverStyle={{ backgroundColor: c().selected }}
                  focusVisibleStyle={focusRing(c())}
                  style={{ paddingHorizontal: space[4], cursor: "pointer" }}
                >
                  <Label variant="caption" tone="mutedInk">
                    {uiText("viewAll")}
                  </Label>
                </View>
              ) : undefined
            }
          >
            <Each of={activeAssignments()} key={(entry) => entry.id}>
              {(entry) => (
                <AssignmentRow
                  assignment={entry()}
                  expanded={expandedAssignments().includes(entry().id)}
                  onToggle={() => toggleAssignment(entry().id)}
                  onConversation={props.onConversation}
                />
              )}
            </Each>
            <Each of={activeTasks()} key={(task) => task.id}>
              {(task) => (
                <CaptainTaskRow
                  task={task()}
                  highlight="blue"
                  onPress={() => props.onTask(task().id)}
                  onOpenFull={
                    props.onOpenFullTask
                      ? () => props.onOpenFullTask?.(task().id)
                      : undefined
                  }
                />
              )}
            </Each>
          </PanelSection>
        </If>

        <If when={readiness().phase === "ready" && !hasAnyLiveFeed()}>
          <View
            style={{
              gap: space[8],
              padding: space[12],
              borderBottomWidth: 1,
              borderColor: c().border,
            }}
          >
            <View style={{ ...row, gap: space[8] }}>
              <StatusDot color={c().green} />
              <Label variant="small" weight={weight.strong} style={{ flex: 1 }}>
                {uiText("captainPanelQuietTitle")}
              </Label>
              <If when={readiness().projects.length > 0}>
                <Label variant="caption" tone="muted">
                  {uiText("captainProjectsReadyCount", {
                    count: readiness().projects.length,
                  })}
                </Label>
              </If>
            </View>
            <Label variant="caption" tone="muted">
              {uiText("captainPanelQuietSummary")}
            </Label>
            <If when={props.onRequirements || tasks().length > 0}>
              <View style={{ ...row, flexWrap: "wrap", gap: space[8] }}>
                <If when={props.onRequirements}>
                  <Button
                    label={uiText("captainOpenRequirements")}
                    tone="plain"
                    size={control.sm}
                    onPress={() => props.onRequirements?.()}
                  />
                </If>
                <If when={tasks().length > 0}>
                  <Button
                    label={uiText("captainOpenTasks")}
                    tone="plain"
                    size={control.sm}
                    onPress={props.onViewAllTasks}
                  />
                </If>
              </View>
            </If>
          </View>
        </If>

        <If when={deliverables().length > 0 || recentArtifacts().length > 0}>
          <PanelSection
            label={uiText("captainRecentDeliverables")}
            count={deliverables().length + recentArtifacts().length}
          >
            <Each of={deliverables()} key={(task) => task.id}>
              {(task) => (
                <CaptainTaskRow
                  task={task()}
                  onPress={() => props.onTask(task().id)}
                  onOpenFull={
                    props.onOpenFullTask
                      ? () => props.onOpenFullTask?.(task().id)
                      : undefined
                  }
                />
              )}
            </Each>
            <Each of={recentArtifacts()} key={(artifact) => artifact.id}>
              {(artifact) => (
                <View
                  role="button"
                  accessibilityLabel={artifact().title}
                  onPress={() => props.onArtifact(artifact())}
                  hoverStyle={{ backgroundColor: c().selected }}
                  focusVisibleStyle={focusRing(c(), "inset")}
                  style={{
                    ...row,
                    gap: space[8],
                    paddingVertical: space[8],
                    paddingHorizontal: space[12],
                    borderBottomWidth: 1,
                    borderColor: c().border,
                    cursor: "pointer",
                  }}
                >
                  <Icon name="artifact" size={icon.sm} tone="muted" />
                  <View style={{ flex: 1, minWidth: 0, gap: space[2] }}>
                    <Label variant="small" lines={1}>
                      {artifact().title}
                    </Label>
                    <Label variant="caption" tone="muted" lines={1}>
                      {[
                        host.agent(artifact().publisherAgentId ?? "")?.name,
                        artifact().versions[0]
                          ? `v${artifact().versions[0]!.number}`
                          : undefined,
                        relativeTime(artifact().updatedAt),
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </Label>
                  </View>
                  <Icon name="right" size={icon.sm} tone="muted" />
                </View>
              )}
            </Each>
          </PanelSection>
        </If>

        <View
          style={{
            borderBottomWidth: 1,
            borderColor: c().border,
          }}
        >
          <View
            role="button"
            accessibilityLabel={uiText("captainModelSettings")}
            accessibilityState={{ expanded: modelControlsExpanded() }}
            onPress={() => modelOpen.set(!modelControlsExpanded())}
            hoverStyle={{ backgroundColor: c().selected }}
            focusVisibleStyle={focusRing(c(), "inset")}
            style={{
              ...row,
              gap: space[8],
              height: space[32],
              paddingHorizontal: space[12],
              cursor: "pointer",
            }}
          >
            <Icon
              name={modelControlsExpanded() ? "down" : "right"}
              size={icon.sm}
              tone="muted"
            />
            <Caption
              text={uiText("captainModelSettings")}
              style={{ flex: 1 }}
            />
            <If when={readiness().captainModelShort}>
              <Label variant="caption" tone="muted" lines={1}>
                {readiness().captainModelShort}
              </Label>
            </If>
          </View>
          <If when={modelControlsExpanded()}>
            <View
              style={{
                paddingHorizontal: space[12],
                paddingBottom: space[12],
                gap: space[8],
              }}
            >
              <View style={{ ...row, gap: space[8] }}>
                <View style={{ flex: 1 }}>
                  <ModelSelect
                    value={props.model() || host.captain()?.model || ""}
                    onChange={props.model.set}
                  />
                </View>
                <Button
                  label={uiText("saveModel")}
                  tone="primary"
                  disabled={!props.model()}
                  busy={savingModel()}
                  onPress={() => {
                    if (savingModel() || !props.model()) return;
                    savingModel.set(true);
                    void host
                      .action(async () => {
                        await host.call("captain", "setModel", {
                          model: props.model(),
                        });
                        props.model.set("");
                      })
                      .finally(() => savingModel.set(false));
                  }}
                />
              </View>
              <Label variant="caption" tone="muted">
                {uiText("chooseTheModelUsedForCaptains")}
              </Label>
            </View>
          </If>
        </View>
      </SmoothScroll>

      <If when={activeQuestion()}>
        {(entry) => (
          <QuestionDialog
            item={entry()}
            phone={phone()}
            onClose={() => questionId.set("")}
            onConversation={
              entry().conversationId && props.onConversation
                ? () => {
                    questionId.set("");
                    props.onConversation?.(entry().conversationId!);
                  }
                : undefined
            }
          />
        )}
      </If>
    </View>
  );
}

function PanelSection(props: {
  label: string;
  count: number;
  accent?: "blue" | "warning";
  trailing?: JSX.Element;
  children?: JSX.Element;
}) {
  const c = colors();
  return (
    <View>
      <View
        style={{
          ...row,
          height: space[32],
          paddingHorizontal: space[12],
          gap: space[8],
          borderBottomWidth: 1,
          borderColor: c().border,
          backgroundColor: c().surface,
        }}
      >
        <If when={props.accent}>
          <StatusDot
            color={props.accent === "warning" ? c().warning : c().blue}
          />
        </If>
        <Caption text={props.label} style={{ flex: 1 }} />
        <If when={props.count > 0}>
          <Label variant="caption" tone="muted">
            {props.count}
          </Label>
        </If>
        {props.trailing}
      </View>
      {props.children}
    </View>
  );
}

function QuestionItemRow(props: {
  item: InteractionView;
  onPress: () => void;
}) {
  const host = useHost();
  const c = colors();
  const agentName = () =>
    host.agent(props.item.agentId)?.name ?? uiText("agent");
  return (
    <View
      role="button"
      accessibilityLabel={props.item.prompt}
      onPress={props.onPress}
      hoverStyle={{ backgroundColor: c().selected }}
      focusVisibleStyle={focusRing(c(), "inset")}
      style={{
        gap: space[4],
        paddingVertical: space[8],
        paddingHorizontal: space[12],
        borderLeftWidth: border.thick,
        borderLeftColor: c().warning,
        borderBottomWidth: 1,
        borderBottomColor: c().border,
        backgroundColor: c().canvas,
        cursor: "pointer",
      }}
    >
      <View style={{ ...row, gap: space[8] }}>
        <AgentFace id={props.item.agentId} size={avatar.sm} />
        <Label
          variant="caption"
          tone="warningInk"
          weight={weight.strong}
          lines={1}
          style={{ flex: 1 }}
        >
          {uiText("confirmationRequestFrom", { name: agentName() })}
        </Label>
        <Label variant="caption" tone="muted">
          {relativeTime(props.item.createdAt)}
        </Label>
      </View>
      <Label variant="small" lines={2}>
        {props.item.prompt}
      </Label>
    </View>
  );
}

function AssignmentRow(props: {
  assignment: CaptainAssignmentView;
  expanded: boolean;
  onToggle: () => void;
  onConversation?: (id: string) => void;
}) {
  const host = useHost();
  const c = colors();
  const text = useText();
  const item = () => props.assignment;
  const conversationName = () =>
    host.conversation(item().conversationId)?.name ?? text("captain");
  const totalTasks = () =>
    item().targets.reduce((sum, target) => sum + target.taskCount, 0);
  return (
    <View style={{ borderBottomWidth: 1, borderColor: c().border }}>
      <View
        role="button"
        accessibilityLabel={`${conversationName()} · ${uiText("captainRoundCount", { round: item().round })}`}
        accessibilityState={{ expanded: props.expanded }}
        onPress={props.onToggle}
        hoverStyle={{ backgroundColor: c().selected }}
        focusVisibleStyle={focusRing(c(), "inset")}
        style={{
          ...row,
          gap: space[8],
          paddingVertical: space[8],
          paddingHorizontal: space[12],
          cursor: "pointer",
        }}
      >
        <Icon
          name={props.expanded ? "down" : "right"}
          size={icon.sm}
          tone="muted"
        />
        <View style={{ flex: 1, minWidth: 0, gap: space[2] }}>
          <View style={{ ...row, gap: space[8] }}>
            <Label
              variant="small"
              weight={weight.strong}
              lines={1}
              style={{ flex: 1 }}
            >
              {conversationName()}
            </Label>
            <Badge
              label={uiText(assignmentStatusKeys[item().status])}
              tone={assignmentTones[item().status]}
              size="caption"
            />
          </View>
          <Label variant="caption" tone="muted" lines={1}>
            {[
              uiText("captainRoundCount", { round: item().round }),
              totalTasks() > 0
                ? uiText("captainAssignmentTasks", { count: totalTasks() })
                : undefined,
              relativeTime(item().updatedAt),
            ]
              .filter(Boolean)
              .join(" · ")}
          </Label>
        </View>
      </View>
      <If when={props.expanded}>
        <View
          style={{
            paddingLeft: space[32],
            paddingRight: space[12],
            paddingBottom: space[8],
            gap: space[4],
          }}
        >
          <Each of={item().targets} key={(target) => target.id}>
            {(target) => (
              <View style={{ ...row, gap: space[8] }}>
                <AgentFace id={target().agentId} size={avatar.sm} />
                <Label variant="caption" lines={1} style={{ flex: 1 }}>
                  {host.agent(target().agentId)?.name ?? target().agentId}
                </Label>
                <Label variant="caption" tone="muted">
                  {uiText(assignmentStatusKeys[target().status])}
                </Label>
                <If when={target().taskCount > 0}>
                  <Label variant="caption" tone="muted">
                    {uiText("captainAssignmentTasks", {
                      count: target().taskCount,
                    })}
                  </Label>
                </If>
              </View>
            )}
          </Each>
          <If
            when={
              props.onConversation &&
              item().conversationId &&
              item().conversationId !== host.captainConversation()?.id
            }
          >
            <View style={{ paddingTop: space[4], alignItems: "flex-start" }}>
              <Button
                label={uiText("openConversation")}
                tone="ghost"
                size={control.sm}
                end="right"
                onPress={() => props.onConversation?.(item().conversationId)}
              />
            </View>
          </If>
        </View>
      </If>
    </View>
  );
}

function CaptainTaskRow(props: {
  task: BoardTaskView;
  highlight?: "blue" | "warning" | "red";
  onPress: () => void;
  onOpenFull?: () => void;
}) {
  const host = useHost();
  const c = colors();
  const task = () => props.task;
  const accentColor = () =>
    props.highlight === "red"
      ? c().red
      : props.highlight === "warning"
        ? c().warning
        : props.highlight === "blue"
          ? c().blue
          : undefined;
  return (
    <View
      style={{
        ...row,
        gap: space[4],
        paddingLeft: accentColor() ? space[12] - border.thick : space[12],
        paddingRight: space[8],
        paddingVertical: space[8],
        borderLeftWidth: accentColor() ? border.thick : 0,
        borderLeftColor: accentColor() ?? "transparent",
        borderBottomWidth: 1,
        borderBottomColor: c().border,
      }}
    >
      <View
        role="button"
        accessibilityLabel={`#${task().number} ${task().title}`}
        onPress={props.onPress}
        hoverStyle={{ backgroundColor: c().selected }}
        focusVisibleStyle={focusRing(c(), "inset")}
        style={{
          ...row,
          flex: 1,
          minWidth: 0,
          gap: space[8],
          paddingVertical: space[2],
          paddingHorizontal: space[4],
          cursor: "pointer",
        }}
      >
        <TaskGlyph status={task().status} size={icon.sm} />
        <View style={{ flex: 1, minWidth: 0, gap: space[2] }}>
          <View style={{ ...row, gap: space[4] }}>
            <Label variant="caption" tone="muted" mono>
              {`#${task().number}`}
            </Label>
            <Label variant="small" lines={1} style={{ flex: 1 }}>
              {task().title}
            </Label>
          </View>
          <Label variant="caption" tone="muted" lines={1}>
            {[
              statusName(task().status),
              task().runStatus === "failed" ? uiText("runFailed") : undefined,
              ownerLine(task(), host.agent),
              taskTime(task()),
            ]
              .filter(Boolean)
              .join(" · ")}
          </Label>
        </View>
      </View>
      <If when={props.onOpenFull}>
        <Button
          label={uiText("taskOpenFullPage")}
          tooltip={uiText("taskOpenFullPage")}
          icon="external"
          iconOnly
          tone="ghost"
          size={control.sm}
          iconSize={icon.sm}
          labelTone="muted"
          hoverTone="ink"
          onPress={() => props.onOpenFull?.()}
        />
      </If>
    </View>
  );
}
