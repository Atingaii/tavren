import type {
  ArtifactView,
  CaptainOperationView,
  ConversationInfo,
  MemberView,
} from "@eta/client-contracts";
import type { Signal } from "nsh";
import type { Layout } from "../../components";
import type { ArtifactFilters } from "./artifacts/filter";
import { View } from "nsh";
import {
  colors,
  Compact,
  focusRing,
  grow,
  Icon,
  Label,
  row,
  SmoothScroll,
} from "../../components";
import { CloseButton } from "../../components/navigation-buttons";
import {
  border,
  icon,
  radius,
  shadow,
  space,
  weight,
} from "../../components/tokens";
import { uiText } from "../../i18n";
import { useHost } from "../../services/host";
import { taskNeedsAttention } from "../tasks/status";
import { ConversationArtifacts } from "./artifacts/conversation-artifacts";
import { CaptainActivityPanel } from "./captain-panel";
import { ConversationMembers } from "./member-list";
import { PanelTask } from "./panel-task";
import { ContextTasks, TasksTab } from "./panel-tasks";
import { Pending } from "./pending";

export type PanelTab = "Context" | "Tasks" | "Pending" | "Artifacts";

const panelTabs = [
  ["Context", "context", "chatContext"],
  ["Tasks", "tasks", "tasks2"],
  ["Pending", "bell", "pending"],
  ["Artifacts", "panel", "chatArtifacts"],
] as const;

/** How many things wait for the user: conversation-scoped for groups, workbench-wide for Captain. */
export function panelAttention(
  host: ReturnType<typeof useHost>,
  id: string,
  captain?: boolean,
) {
  return (
    host.pending().filter((entry) => captain || entry.conversationId === id)
      .length +
    host
      .tasks()
      .filter((entry) => captain || entry.conversationId === id)
      .filter(taskNeedsAttention).length +
    host
      .list<CaptainOperationView>("captain", "operations")
      .filter(
        (op) =>
          op.status === "pending" &&
          op.requiresApproval &&
          (captain || op.payload.originConversationId === id),
      ).length
  );
}

export function ConversationPanel(props: {
  id: string;
  layout: Layout;
  captain?: boolean;
  taskId?: string;
  drawer: boolean;
  tab: Signal<PanelTab>;
  artifactFilters: Signal<ArtifactFilters>;
  model: Signal<string>;
  info?: ConversationInfo;
  members: MemberView[];
  group: boolean;
  memberSteps: string;
  onToggleSteps: (session: string) => void;
  onInspect: (value: { id: string; session: string }) => void;
  onInvite: () => void;
  onRemove: (agentId: string) => void;
  onTask: (id: string) => void;
  onOpenFullTask?: (id: string) => void;
  onRelatedTask: (id: string) => void;
  onCloseTask: () => void;
  onCloseDrawer: () => void;
  onRoutines: (id?: string) => void;
  onConversation?: (id: string) => void;
  onRequirements?: (id?: string) => void;
  onModelServices?: () => void;
  onArtifact: (artifact: ArtifactView, version?: number) => void;
  reloadArtifacts: () => void;
}) {
  const host = useHost();
  const c = colors();
  const panel = props.tab;
  const model = props.model;
  const phone = () => props.layout === "phone";
  const tasks = () =>
    host.tasks().filter((entry) => entry.conversationId === props.id);
  const needsAttention = () => panelAttention(host, props.id, props.captain);
  const artifactCount = () =>
    host
      .artifacts()
      .filter((entry) => props.captain || entry.conversationId === props.id)
      .length;
  /** The tablet or phone Captain drawer: tabs start at the left, the close button sits at the right. */
  const docked = () => props.drawer;
  const tabLabel = (tab: (typeof panelTabs)[number]) =>
    props.captain && tab[0] === "Context"
      ? uiText("captainActivityTab")
      : uiText(tab[2]);
  return <PanelTabs />;

  function PanelTabs() {
    return (
      <Compact>
        <View style={{ ...grow, backgroundColor: c().surface }}>
          <View
            style={{
              ...row,
              alignItems: "stretch",
              justifyContent: "space-between",
              height: space[40],
              flexShrink: 0,
              borderBottomWidth: 1,
              borderColor: c().border,
            }}
          >
            <View
              role="tablist"
              style={{
                ...row,
                alignItems: "center",
                flex: 1,
                minWidth: 0,
                paddingHorizontal: space[8],
                gap: space[4],
              }}
            >
              <Each of={panelTabs}>
                {(tab) => {
                  const selected = () =>
                    props.taskId ? tab()[0] === "Tasks" : panel() === tab()[0];
                  return (
                    <View
                      role="button"
                      accessibilityLabel={tabLabel(tab())}
                      accessibilityState={{ selected: selected() }}
                      onPress={() => {
                        panel.set(tab()[0]);
                        if (props.taskId) props.onCloseTask();
                      }}
                      hoverStyle={
                        selected()
                          ? undefined
                          : { backgroundColor: c().selected }
                      }
                      focusVisibleStyle={focusRing(c(), "inset")}
                      style={{
                        ...row,
                        height: space[24] + space[4],
                        gap: space[4],
                        paddingHorizontal: space[8],
                        borderRadius: radius.md,
                        borderWidth: border.hair,
                        borderColor: selected() ? c().border : "transparent",
                        boxShadow: selected() ? [shadow.float] : undefined,
                        cursor: "pointer",
                        backgroundColor: selected()
                          ? c().canvas
                          : "transparent",
                      }}
                    >
                      <Icon
                        name={tab()[1]}
                        size={icon.sm}
                        tone={selected() ? "blue" : "muted"}
                      />
                      <If when={selected()}>
                        <Label variant="small" weight={weight.strong}>
                          {tabLabel(tab())}
                        </Label>
                      </If>
                      <If when={tab()[0] === "Pending" && needsAttention()}>
                        <Label variant="caption" tone="warningInk" mono>
                          {needsAttention()}
                        </Label>
                      </If>
                      <If
                        when={
                          tab()[0] === "Artifacts" &&
                          selected() &&
                          artifactCount()
                        }
                      >
                        <Label variant="caption" tone="muted" mono>
                          {artifactCount()}
                        </Label>
                      </If>
                    </View>
                  );
                }}
              </Each>
            </View>
            <If when={docked()}>
              <View style={{ ...row, paddingHorizontal: space[8] }}>
                <CloseButton
                  iconSize={icon.sm}
                  style={{ backgroundColor: "transparent" }}
                  onPress={props.onCloseDrawer}
                />
              </View>
            </If>
          </View>
          <If when={props.taskId}>
            {(id) => (
              // Keyed by the task: a related task opened from this one is a new detail, not this one renamed.
              <Each of={[id()]}>
                {(task) => (
                  <PanelTask
                    id={task()}
                    layout={props.layout}
                    onClose={props.onCloseTask}
                    onTask={props.onRelatedTask}
                    onOpenFull={props.onOpenFullTask}
                    onArtifact={props.onArtifact}
                  />
                )}
              </Each>
            )}
          </If>
          <If
            when={!props.taskId && panel() === "Pending"}
            else={
              <If when={!props.taskId}>
                <If
                  when={panel() === "Artifacts"}
                  else={
                    <If
                      when={props.captain && panel() === "Context"}
                      else={
                        <SmoothScroll style={grow} scrollbar={false}>
                          <If when={panel() === "Context" && !props.captain}>
                            <ContextTasks
                              tasks={tasks()}
                              onTask={props.onTask}
                              onViewAll={() => panel.set("Tasks")}
                            />
                          </If>
                          <If when={panel() === "Tasks"}>
                            <TasksTab
                              conversationId={props.id}
                              defaultAll={props.captain}
                              onTask={props.onTask}
                            />
                          </If>
                          <If when={panel() === "Context" && !props.captain}>
                            <ConversationArtifacts
                              conversationId={props.id}
                              tab={panel()}
                              filters={props.artifactFilters}
                              onViewAll={() => panel.set("Artifacts")}
                              phone={phone()}
                              onOpen={props.onArtifact}
                              onTask={props.onTask}
                              reload={props.reloadArtifacts}
                            />
                          </If>
                          <If when={panel() === "Context" && !props.captain}>
                            <ConversationMembers
                              members={props.members}
                              group={props.group}
                              info={props.info}
                              expandedSession={props.memberSteps}
                              onToggleSteps={props.onToggleSteps}
                              onInspect={props.onInspect}
                              onInvite={props.onInvite}
                              onRemove={props.onRemove}
                            />
                          </If>
                        </SmoothScroll>
                      }
                    >
                      <CaptainActivityPanel
                        layout={props.layout}
                        model={model}
                        onTask={props.onTask}
                        onOpenFullTask={props.onOpenFullTask}
                        onConversation={props.onConversation}
                        onArtifact={props.onArtifact}
                        onViewAllTasks={() => panel.set("Tasks")}
                        onRequirements={props.onRequirements}
                        onModelServices={props.onModelServices}
                      />
                    </If>
                  }
                >
                  {/* The Artifacts tab scrolls its list between the filters and the pages. */}
                  <ConversationArtifacts
                    conversationId={props.id}
                    tab={panel()}
                    filters={props.artifactFilters}
                    phone={phone()}
                    onOpen={props.onArtifact}
                    onTask={props.onTask}
                    reload={props.reloadArtifacts}
                  />
                </If>
              </If>
            }
          >
            <Pending
              conversationId={props.captain ? undefined : props.id}
              panelMode
              layout={props.layout}
              onTask={props.onTask}
              onRoutines={props.onRoutines}
              onConversation={props.onConversation}
            />
          </If>
        </View>
      </Compact>
    );
  }
}
