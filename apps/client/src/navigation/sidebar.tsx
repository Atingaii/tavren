import type {
  ConversationSummary,
  RoutineSummary,
} from "@eta/client-contracts";
import type { KeyEvent, ViewRef } from "nsh";
import type { Layout } from "../components";
import type { ChatListProps } from "./chat-list";
import type { Destination, Navigation } from "./routes";
import { computed, signal, View } from "nsh";
import { paneWidth } from "../app/pane-width";
import {
  Caption,
  colors,
  focusRing,
  Icon,
  Label,
  PaneHandle,
  row,
  sizes,
  SmoothScroll,
} from "../components";
import { pickerTarget } from "../components/element-picker";
import { StatusDot } from "../components/status-dot";
import { border, icon, radius, space, weight } from "../components/tokens";
import { uiText, useText } from "../i18n";
import { useHost } from "../services/host";
import { ChatList } from "./chat-list";
import { secondarySections } from "./routes";

/** A destination: a row in a list, a cell in the tablet rail, a tab on a phone. */
const itemHeight = {
  wide: 32,
  rail: 48,
  phone: sizes.phoneNav - border.hair,
} as const;
const phoneItemWidth = "20%";
const badgeHeight = 16;
const defaultVisibleProjects = 5;
const expandedProjectsMaxHeight = 224;
const treeKeys = [
  "ArrowDown",
  "ArrowUp",
  "ArrowLeft",
  "ArrowRight",
  "Home",
  "End",
];

export function NavItem(props: {
  item: Destination;
  selected: boolean;
  layout: Layout;
  count?: number;
  compact?: boolean;
  secondary?: boolean;
  onPress: () => void;
}) {
  const c = colors();
  const text = useText();
  const picker = pickerTarget(
    "NavItem",
    "apps/client/src/navigation/sidebar.tsx",
  );
  const wide = () => props.layout === "desktop";
  const phone = () => props.layout === "phone";
  return (
    <View
      {...picker}
      role="button"
      accessibilityLabel={text(props.item[1])}
      accessibilityState={{ selected: props.selected }}
      onPress={() => props.onPress()}
      hoverStyle={{ backgroundColor: c().selected }}
      focusVisibleStyle={focusRing(c(), "inset")}
      style={{
        ...(wide() ? row : { alignItems: "center", justifyContent: "center" }),
        height: wide()
          ? itemHeight.wide
          : phone()
            ? itemHeight.phone
            : itemHeight.rail,
        width: phone() ? phoneItemWidth : "100%",
        flexShrink: 0,
        paddingLeft: wide()
          ? props.selected
            ? space[12] - border.thick
            : space[12]
          : 0,
        paddingRight: wide() ? space[12] : 0,
        borderLeftWidth: wide() && props.selected ? border.thick : 0,
        borderLeftColor: wide() && props.selected ? c().blue : "transparent",
        gap: wide() ? space[8] : space[4],
        backgroundColor:
          props.selected && !phone() ? c().selected : "transparent",
        cursor: "pointer",
      }}
    >
      <Icon
        name={props.item[2]}
        size={wide() ? icon.sm : phone() ? icon.lg : icon.md}
        tone={
          props.selected
            ? wide()
              ? "blue"
              : "ink"
            : props.secondary
              ? "muted"
              : wide()
                ? "mutedInk"
                : "muted"
        }
        testID={wide() ? `sidebar-nav-icon-${props.item[0]}` : undefined}
      />
      <Label
        variant={wide() ? "small" : "caption"}
        tone={
          props.selected
            ? "ink"
            : props.secondary
              ? "mutedInk"
              : wide()
                ? "ink"
                : "muted"
        }
        weight={props.selected ? weight.strong : weight.regular}
        style={wide() ? { flex: 1 } : undefined}
      >
        {text(props.item[1])}
      </Label>
      <If when={(props.count ?? 0) > 0}>
        <Label
          variant="caption"
          tone={wide() ? "warningInk" : "buttonInk"}
          weight={wide() ? weight.strong : weight.regular}
          mono={wide()}
          style={
            wide()
              ? {
                  paddingHorizontal: space[4],
                  paddingVertical: 1,
                  borderRadius: radius.sm,
                  backgroundColor: c().warningFill,
                }
              : {
                  position: "absolute",
                  height: badgeHeight,
                  minWidth: badgeHeight,
                  borderRadius: radius.sm,
                  textAlign: "center",
                  top: phone() ? 8 : 4,
                  left: phone() ? "56%" : "62%",
                  backgroundColor: phone() ? c().blue : c().button,
                }
          }
        >
          {props.count}
        </Label>
      </If>
    </View>
  );
}

/**
 * Narrower desktop Session & Project Navigator beside the active pane.
 * Primary workspace tabs (Captain, Requirements, Tasks, Knowledge) and Settings live in
 * `DesktopWorkspaceBar` so nothing is duplicated across two nav surfaces.
 */
export function DesktopSidebar(
  props: Navigation &
    Omit<ChatListProps, "layout"> & {
      collapsed: boolean;
      onToggle: () => void;
      onDelegation?: () => void;
      selectedProjectId?: string;
      onProject?: (projectId: string) => void;
    },
) {
  const text = useText();
  const c = colors();
  const host = useHost();
  const opsOpen = signal(false);
  const projectsExpanded = signal(false);
  const expandedProjects = signal(new Set<string>());
  const projectRows = new Map<string, ViewRef>();
  let search = "";
  let lastSearch = 0;
  const secondaryActive = () =>
    props.page === "routines" || props.page === "plugins";
  const opsExpanded = () => opsOpen() || secondaryActive();
  const projects = () => host.workspaceProjects();
  const visibleProjects = () =>
    projectsExpanded()
      ? projects()
      : projects().slice(0, defaultVisibleProjects);
  const sessionsByProject = computed(() => {
    const grouped = new Map<string, ConversationSummary[]>();
    for (const session of host.conversations()) {
      if (session.kind !== "group" || session.archived || !session.projectId)
        continue;
      const sessions = grouped.get(session.projectId);
      if (sessions) sessions.push(session);
      else grouped.set(session.projectId, [session]);
    }
    return grouped;
  });
  const sessionsFor = (id: string) => sessionsByProject().get(id) ?? [];

  function toggleProject(id: string, expand = !expandedProjects().has(id)) {
    expandedProjects.update((current) => {
      const next = new Set(current);
      if (expand) next.add(id);
      else next.delete(id);
      return next;
    });
  }
  function registerRow(id: string, node: ViewRef | null) {
    if (node) projectRows.set(id, node);
    else projectRows.delete(id);
  }
  function treeKey(event: KeyEvent, id: string, projectId: string) {
    if (
      event.modifiers.platform ||
      event.modifiers.control ||
      event.modifiers.alt
    )
      return;
    const { key } = event;
    if (key === "ArrowLeft") {
      if (id !== projectId) projectRows.get(projectId)?.focus();
      else if (expandedProjects().has(projectId))
        toggleProject(projectId, false);
      return;
    }
    if (key === "ArrowRight") {
      const first = sessionsFor(projectId)[0];
      if (id !== projectId || !first) return;
      if (expandedProjects().has(projectId)) projectRows.get(first.id)?.focus();
      else toggleProject(projectId, true);
      return;
    }
    const rows = visibleProjects().flatMap((project) => [
      { id: project.id, name: project.name },
      ...(expandedProjects().has(project.id) ? sessionsFor(project.id) : []),
    ]);
    const current = rows.findIndex((entry) => entry.id === id);
    const nextIndex =
      key === "Home"
        ? 0
        : key === "End"
          ? rows.length - 1
          : key === "ArrowUp"
            ? current - 1
            : key === "ArrowDown"
              ? current + 1
              : -1;
    const next = rows[nextIndex];
    if (next) projectRows.get(next.id)?.focus();
    if (key.length !== 1 || !/^[\p{L}\p{N}]$/u.test(key)) return;
    const now = Date.now();
    search = (now - lastSearch < 650 ? search : "") + key.toLowerCase();
    lastSearch = now;
    const ranked = [...rows.slice(current + 1), ...rows.slice(0, current + 1)];
    const match = ranked.find((candidate) =>
      candidate.name.toLowerCase().startsWith(search),
    );
    if (match) projectRows.get(match.id)?.focus();
  }
  const projectsSectionLabel = () =>
    props.page === "knowledge"
      ? uiText("navigatorProjectsKnowledge")
      : uiText("navigatorProjectsRequirements");
  const routineAlerts = () =>
    host
      .list<RoutineSummary>("routines")
      .reduce((sum, item) => sum + item.unseenFailures, 0);

  return (
    <If when={!props.collapsed}>
      <View
        testID="desktop-sidebar"
        style={{
          width: paneWidth("sidebar"),
          height: "100%",
          flexShrink: 0,
          borderRightWidth: 1,
          borderColor: c().border,
          backgroundColor: c().surface,
        }}
      >
        <ChatList
          layout="desktop"
          collapsed={false}
          selected={props.selected}
          onConversation={props.onConversation}
          onCreate={props.onCreate}
          onArchived={props.onArchived}
        />
        <If when={projects().length > 0}>
          <View
            testID="sidebar-projects"
            style={{
              flexShrink: 0,
              borderTopWidth: 1,
              borderColor: c().border,
            }}
          >
            <View
              style={{
                ...row,
                justifyContent: "space-between",
                height: space[24],
                paddingHorizontal: space[12],
                gap: space[8],
                borderBottomWidth: 1,
                borderColor: c().border,
              }}
            >
              <Caption
                text={projectsSectionLabel()}
                style={{ flex: 1, minWidth: 0 }}
              />
              <Label variant="caption" tone="muted" mono>
                {projects().length}
              </Label>
            </View>
            <SmoothScroll
              style={{ maxHeight: expandedProjectsMaxHeight }}
              scrollbar={false}
            >
              <View role="tree" accessibilityLabel={uiText("projectTreeLabel")}>
                <Each of={visibleProjects()} key={(project) => project.id}>
                  {(project) => {
                    const selected = () =>
                      props.selectedProjectId === project().id;
                    const open = () => expandedProjects().has(project().id);
                    const hasSessions = () =>
                      sessionsFor(project().id).length > 0;
                    return (
                      <View>
                        <View
                          style={{
                            ...row,
                            borderBottomWidth: border.hair,
                            borderColor: c().border,
                          }}
                        >
                          <If
                            when={hasSessions()}
                            else={<View style={{ width: space[24] }} />}
                          >
                            <View
                              role="button"
                              testID={`sidebar-project-expand-${project().id}`}
                              accessibilityLabel={uiText(
                                open() ? "collapseProject" : "expandProject",
                                { name: project().name },
                              )}
                              accessibilityState={{ expanded: open() }}
                              onPress={() => toggleProject(project().id)}
                              focusVisibleStyle={focusRing(c(), "inset")}
                              style={{
                                width: space[24],
                                alignSelf: "stretch",
                                alignItems: "center",
                                justifyContent: "center",
                                cursor: "pointer",
                              }}
                            >
                              <Icon
                                name={open() ? "down" : "right"}
                                size={icon.sm}
                                tone="muted"
                              />
                            </View>
                          </If>
                          <View
                            testID={`sidebar-project-${project().id}`}
                            role="treeitem"
                            focusable
                            ref={(node) => registerRow(project().id, node)}
                            accessibilityLabel={project().name}
                            accessibilityLevel={1}
                            accessibilityState={{
                              selected: selected(),
                              expanded: hasSessions() ? open() : undefined,
                            }}
                            tooltip={`${project().name} — ${project().display}`}
                            captureKeys={treeKeys}
                            onKeyDown={(event) =>
                              treeKey(event, project().id, project().id)
                            }
                            onPress={() =>
                              props.onProject
                                ? props.onProject(project().id)
                                : props.onNavigate("requirements")
                            }
                            hoverStyle={{ backgroundColor: c().selected }}
                            focusVisibleStyle={focusRing(c(), "inset")}
                            style={{
                              flex: 1,
                              minWidth: 0,
                              gap: space[2],
                              paddingVertical: space[4],
                              paddingHorizontal: space[8],
                              borderRadius: radius.lg,
                              backgroundColor: selected()
                                ? c().selected
                                : "transparent",
                              cursor: "pointer",
                            }}
                          >
                            <View
                              testID={`sidebar-project-name-${project().id}`}
                              style={{ ...row, minWidth: 0, gap: space[4] }}
                            >
                              <Icon
                                name="folder"
                                size={icon.sm}
                                tone={selected() ? "blue" : "muted"}
                              />
                              <Label
                                variant="small"
                                weight={
                                  selected() ? weight.strong : weight.regular
                                }
                                tone="ink"
                                lines={1}
                                style={{ flex: 1, minWidth: 0 }}
                              >
                                {project().name}
                              </Label>
                            </View>
                            <View
                              testID={`sidebar-project-path-${project().id}`}
                              style={{ width: "100%" }}
                            >
                              <Label
                                variant="caption"
                                tone="muted"
                                mono
                                lines={1}
                              >
                                {project().display}
                              </Label>
                            </View>
                          </View>
                        </View>
                        <If when={open()}>
                          <View
                            role="group"
                            style={{
                              marginLeft: space[16],
                              paddingLeft: space[8],
                              borderLeftWidth: border.hair,
                              borderColor: c().border,
                            }}
                          >
                            <Each
                              of={sessionsFor(project().id)}
                              key={(session) => session.id}
                            >
                              {(session) => (
                                <View
                                  role="treeitem"
                                  testID={`sidebar-project-session-${session().id}`}
                                  focusable
                                  ref={(node) =>
                                    registerRow(session().id, node)
                                  }
                                  accessibilityLabel={session().name}
                                  accessibilityLevel={2}
                                  accessibilityState={{
                                    selected: props.selected === session().id,
                                  }}
                                  captureKeys={treeKeys}
                                  onKeyDown={(event) =>
                                    treeKey(event, session().id, project().id)
                                  }
                                  onPress={() =>
                                    props.onConversation(session().id)
                                  }
                                  focusVisibleStyle={focusRing(c(), "inset")}
                                  hoverStyle={{ backgroundColor: c().selected }}
                                  style={{
                                    ...row,
                                    height: space[32],
                                    gap: space[8],
                                    paddingHorizontal: space[8],
                                    borderRadius: radius.lg,
                                    backgroundColor:
                                      props.selected === session().id
                                        ? c().selected
                                        : "transparent",
                                    cursor: "pointer",
                                  }}
                                >
                                  <Icon
                                    name="chat"
                                    size={icon.sm}
                                    tone="muted"
                                  />
                                  <Label
                                    variant="small"
                                    lines={1}
                                    style={{ flex: 1, minWidth: 0 }}
                                  >
                                    {session().name}
                                  </Label>
                                </View>
                              )}
                            </Each>
                          </View>
                        </If>
                      </View>
                    );
                  }}
                </Each>
              </View>
            </SmoothScroll>
            <If when={projects().length > defaultVisibleProjects}>
              <View
                testID="sidebar-projects-toggle"
                role="button"
                accessibilityLabel={
                  projectsExpanded()
                    ? uiText("showFewerProjects")
                    : uiText("showAllProjects", { count: projects().length })
                }
                accessibilityState={{ expanded: projectsExpanded() }}
                onPress={() => projectsExpanded.set(!projectsExpanded())}
                hoverStyle={{ backgroundColor: c().selected }}
                focusVisibleStyle={focusRing(c(), "inset")}
                style={{
                  ...row,
                  justifyContent: "space-between",
                  height: space[32],
                  paddingHorizontal: space[12],
                  gap: space[8],
                  borderBottomWidth: 1,
                  borderColor: c().border,
                  cursor: "pointer",
                }}
              >
                <Label variant="caption" tone="mutedInk" lines={1}>
                  {projectsExpanded()
                    ? uiText("showFewerProjects")
                    : uiText("showAllProjects", { count: projects().length })}
                </Label>
                <Icon
                  name={projectsExpanded() ? "down" : "right"}
                  size={icon.sm}
                  tone="muted"
                />
              </View>
            </If>
          </View>
        </If>
        <View
          style={{
            flexShrink: 0,
            borderTopWidth: 1,
            borderColor: c().border,
          }}
        >
          <View
            role="button"
            accessibilityLabel={text("operations")}
            accessibilityState={{ expanded: opsExpanded() }}
            onPress={() => opsOpen.set(!opsExpanded())}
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
              name={opsExpanded() ? "down" : "right"}
              size={icon.sm}
              tone="muted"
            />
            <Caption text={text("operations")} style={{ flex: 1 }} />
            <If when={routineAlerts() > 0}>
              <StatusDot color={c().red} />
            </If>
          </View>
          <If when={opsExpanded()}>
            <View style={{ paddingBottom: space[4] }}>
              <Each of={secondarySections}>
                {(item) => (
                  <NavItem
                    item={item()}
                    layout="desktop"
                    compact
                    secondary
                    selected={props.page === item()[0]}
                    onPress={() => props.onNavigate(item()[0])}
                  />
                )}
              </Each>
              <If when={props.onDelegation && host.can("workbenchPolicy.get")}>
                <NavItem
                  item={["settings", "delegation", "lock"]}
                  layout="desktop"
                  compact
                  secondary
                  selected={false}
                  onPress={() => props.onDelegation?.()}
                />
              </If>
            </View>
          </If>
        </View>
        <PaneHandle pane="sidebar" />
      </View>
    </If>
  );
}
