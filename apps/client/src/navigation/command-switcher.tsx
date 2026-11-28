import type { ScrollRef } from "nsh";
import type { IconName } from "../components/icons";
import type { SettingsSection } from "../pages/settings/overview";
import type { Page } from "./routes";
import { computed, effect, keymap, signal, View } from "nsh";
import { Input } from "nsh/base";
import {
  colors,
  focusRing,
  fontFamily,
  Fonts,
  Icon,
  Label,
  Modal,
  row,
  SmoothScroll,
  textFaces,
  textStyle,
} from "../components";
import {
  border,
  control,
  icon,
  radius,
  space,
  weight,
} from "../components/tokens";
import { uiText, useText } from "../i18n";
import { taskNeedsAttention } from "../pages/tasks/status";
import { useHost } from "../services/host";
import { Kbd, MonoChip } from "../ui";

const switcherWidth = 560;
const switcherMaxListHeight = 360;
const switcherSearchHeight = 44;
const switcherRowHeight = 44;
const sectionHeight = 28;
const defaultDynamicLimit = 8;
const maxSearchResults = 40;

interface CommandItem {
  id: string;
  group: string;
  label: string;
  detail?: string;
  mono?: string;
  icon: IconName;
  keywords: string;
  cappedWhenEmpty?: boolean;
  run: () => void;
}

function matchRank(item: CommandItem, query: string): number {
  const mono = item.mono?.toLowerCase();
  const label = item.label.toLowerCase();
  if (mono === query || label === query) return 0;
  if (mono?.startsWith(query) || label.startsWith(query)) return 1;
  return 2;
}

export interface CommandSwitcherProps {
  page: Page;
  sidebarCollapsed: boolean;
  onClose: () => void;
  onNavigate: (page: Page) => void;
  onConversation: (id: string) => void;
  onRequirement: (id: string) => void;
  onTask: (id: string) => void;
  onSettings: (section?: SettingsSection) => void;
  onNewGroup: () => void;
  onNewTask: () => void;
  onToggleSidebar: () => void;
  onTogglePanel?: () => void;
}

/**
 * Rex-inspired `⌘K` / `Ctrl+K` command & destination switcher.
 * Filters existing workspaces, live sessions, requirements, tasks, actions, and settings
 * without introducing any new backend API or mutating browser history on open/cancel.
 */
export function CommandSwitcher(props: CommandSwitcherProps) {
  const c = colors();
  const fonts = Fonts();
  const type = textFaces();
  const text = useText();
  const host = useHost();

  const query = signal("");
  const activeIndex = signal(0);
  let listRef: ScrollRef | null = null;
  let scrollY = 0;

  const allItems = computed<CommandItem[]>(() => {
    const items: CommandItem[] = [];
    const workspaceGroup = uiText("commandSwitcherWorkspaces");
    const actionGroup = uiText("commandSwitcherActions");
    const sessionGroup = uiText("commandSwitcherGroups");
    const reqGroup = uiText("commandSwitcherRequirements");
    const taskGroup = uiText("commandSwitcherTasks");
    const settingsGroup = uiText("commandSwitcherSettings");

    items.push(
      {
        id: "ws:captain",
        group: workspaceGroup,
        label: text("captain"),
        detail: text("brandSubtitle"),
        icon: "chat",
        keywords: "captain home dialogue orchestrator 对话 首页",
        run: () => props.onNavigate("captain"),
      },
      {
        id: "ws:requirements",
        group: workspaceGroup,
        label: text("requirements"),
        icon: "requirements",
        keywords: "requirements spec acceptance 需求 规格 验收",
        run: () => props.onNavigate("requirements"),
      },
      {
        id: "ws:tasks",
        group: workspaceGroup,
        label: text("tasks"),
        icon: "tasks",
        keywords: "tasks board list plan 任务 看板 列表",
        run: () => props.onNavigate("tasks"),
      },
      {
        id: "ws:knowledge",
        group: workspaceGroup,
        label: text("knowledge"),
        icon: "book",
        keywords: "knowledge dreaming docs 知识 复盘 文档",
        run: () => props.onNavigate("knowledge"),
      },
      {
        id: "ws:routines",
        group: workspaceGroup,
        label: text("routines"),
        icon: "routines",
        keywords: "routines schedule cron 定时任务 巡检",
        run: () => props.onNavigate("routines"),
      },
      {
        id: "ws:plugins",
        group: workspaceGroup,
        label: text("plugins"),
        icon: "plugins",
        keywords: "plugins extensions skills 插件 扩展",
        run: () => props.onNavigate("plugins"),
      },
    );

    items.push(
      {
        id: "act:toggle-sidebar",
        group: actionGroup,
        label: uiText("commandSwitcherToggleSidebar"),
        icon: "sidebar",
        keywords: "sidebar navigator toggle collapse expand 侧栏 导航",
        run: () => props.onToggleSidebar(),
      },
      {
        id: "act:new-group",
        group: actionGroup,
        label: text("newGroup"),
        icon: "plus",
        keywords: "new group conversation session 新建 群组 会话",
        run: () => props.onNewGroup(),
      },
      {
        id: "act:new-task",
        group: actionGroup,
        label: uiText("new"),
        detail: text("tasks"),
        icon: "plus",
        keywords: "new task create 新建 任务",
        run: () => props.onNewTask(),
      },
    );

    if (props.onTogglePanel) {
      const togglePanel = props.onTogglePanel;
      items.push({
        id: "act:toggle-panel",
        group: actionGroup,
        label: uiText("commandSwitcherTogglePanel"),
        icon: "panel",
        keywords: "activity pending panel inspector 活动 待处理 面板",
        run: () => togglePanel(),
      });
    }

    const groups = host
      .conversations()
      .filter((entry) => entry.kind === "group" && !entry.archived)
      .sort(
        (a, b) =>
          Math.max(b.lastMessageAt ?? 0, b.updatedAt) -
          Math.max(a.lastMessageAt ?? 0, a.updatedAt),
      );
    for (const group of groups) {
      const project = host
        .projects()
        .find((entry) => entry.id === group.projectId);
      items.push({
        id: `group:${group.id}`,
        group: sessionGroup,
        label: group.name,
        mono: project?.display,
        icon: "chat",
        keywords: `${group.name} ${project?.name ?? ""} ${project?.display ?? ""} group session 群组`,
        cappedWhenEmpty: true,
        run: () => props.onConversation(group.id),
      });
    }

    const requirements = [...host.requirements()].sort(
      (a, b) => b.updatedAt - a.updatedAt,
    );
    for (const req of requirements) {
      const code = `REQ-${req.number}`;
      items.push({
        id: `req:${req.id}`,
        group: reqGroup,
        label: req.title,
        mono: code,
        icon: "requirements",
        keywords: `${code} ${req.title} ${req.status} requirement 需求`,
        cappedWhenEmpty: true,
        run: () => props.onRequirement(req.id),
      });
    }

    const tasks = [...host.tasks()]
      .filter((entry) => !entry.archivedAt)
      .sort(
        (a, b) =>
          Number(taskNeedsAttention(b)) - Number(taskNeedsAttention(a)) ||
          b.updatedAt - a.updatedAt,
      );
    for (const task of tasks) {
      const code = `#${task.number}`;
      items.push({
        id: `task:${task.id}`,
        group: taskGroup,
        label: task.title,
        mono: code,
        icon: "tasks",
        keywords: `${code} ${task.title} ${task.status} task 任务`,
        cappedWhenEmpty: true,
        run: () => props.onTask(task.id),
      });
    }

    const settingsTargets: readonly [
      SettingsSection,
      string,
      IconName,
      string,
    ][] = [
      [
        "Model services",
        text("modelServices"),
        "plugsConnected",
        "model provider api codex 模型 服务",
      ],
      [
        "Runtimes",
        text("runtimes"),
        "cpu",
        "runtime codex claude cli 运行时 运行方式",
      ],
      ["Machines", text("machines"), "monitor", "machine ssh daemon 机器"],
      ["Delegation", text("delegation"), "lock", "delegation policy 委托 策略"],
      [
        "Appearance",
        text("appearance"),
        "palette",
        "appearance theme dark light font 外观 主题 深色 浅色",
      ],
    ];
    items.push({
      id: "settings:root",
      group: settingsGroup,
      label: text("settings"),
      icon: "settings",
      keywords: "settings preferences 设置 偏好",
      run: () => props.onSettings(),
    });
    for (const [section, label, sectionIcon, keywords] of settingsTargets) {
      items.push({
        id: `settings:${section}`,
        group: settingsGroup,
        label: `${text("settings")} › ${label}`,
        icon: sectionIcon,
        keywords: `${label} ${section} ${keywords}`,
        run: () => props.onSettings(section),
      });
    }

    return items;
  });

  const filtered = computed(() => {
    const terms = query().trim().toLowerCase().split(/\s+/).filter(Boolean);
    if (!terms.length) {
      const counts = new Map<string, number>();
      return allItems().filter((item) => {
        if (!item.cappedWhenEmpty) return true;
        const next = (counts.get(item.group) ?? 0) + 1;
        counts.set(item.group, next);
        return next <= defaultDynamicLimit;
      });
    }
    const fullQuery = terms.join(" ");
    return allItems()
      .filter((item) => {
        const haystack =
          `${item.label} ${item.detail ?? ""} ${item.mono ?? ""} ${item.keywords}`.toLowerCase();
        return terms.every((term) => haystack.includes(term));
      })
      .sort((a, b) => matchRank(a, fullQuery) - matchRank(b, fullQuery))
      .slice(0, maxSearchResults);
  });

  effect(() => {
    const count = filtered().length;
    if (count === 0) activeIndex.set(0);
    else if (activeIndex() >= count) activeIndex.set(0);
  });

  function move(delta: 1 | -1) {
    const list = filtered();
    if (!list.length) return;
    selectIndex((activeIndex() + delta + list.length) % list.length);
  }

  function selectIndex(index: number) {
    if (index < 0) return;
    activeIndex.set(index);
    let sections = 0;
    const list = filtered();
    for (let current = 0; current <= index; current += 1) {
      if (current === 0 || list[current]?.group !== list[current - 1]?.group)
        sections += 1;
    }
    const top = index * switcherRowHeight + sections * sectionHeight;
    const bottom = top + switcherRowHeight;
    if (top < scrollY) listRef?.scrollTo({ y: top });
    else if (bottom > scrollY + switcherMaxListHeight) {
      listRef?.scrollTo({ y: bottom - switcherMaxListHeight });
    }
  }

  function execute(item: CommandItem | undefined) {
    if (!item) return;
    props.onClose();
    item.run();
  }

  keymap.bind(
    {
      down: () => move(1),
      up: () => move(-1),
      home: () => selectIndex(0),
      end: () => selectIndex(filtered().length - 1),
    },
    { when: "always", repeat: true },
  );
  keymap.bind("enter", () => execute(filtered()[activeIndex()]), {
    when: "always",
  });

  return (
    <Modal
      title={uiText("commandSwitcher")}
      width={switcherWidth}
      hideHeader
      modalFocus
      blurBackdrop={false}
      panelStyle={{ borderRadius: radius.lg }}
      onClose={props.onClose}
    >
      <View testID="command-switcher" style={{ backgroundColor: c().canvas }}>
        <View
          style={{
            ...row,
            height: switcherSearchHeight,
            paddingHorizontal: space[12],
            gap: space[8],
            borderBottomWidth: 1,
            borderColor: c().border,
            backgroundColor: c().surface,
          }}
        >
          <Icon name="search" size={icon.md} tone="blue" />
          <Input
            accessibilityLabel={uiText("commandSwitcher")}
            value={query()}
            placeholder={uiText("commandSwitcherPlaceholder")}
            autoFocus
            submitBehavior="submit"
            onChange={({ value }) => {
              query.set(value);
              activeIndex.set(0);
              listRef?.scrollTo({ y: 0 });
            }}
            onSubmit={() => execute(filtered()[activeIndex()])}
            style={{
              flex: 1,
              minWidth: 0,
              height: control.lg,
              color: c().ink,
              placeholderColor: c().muted,
              backgroundColor: "transparent",
              borderWidth: 0,
              fontFamily: fontFamily(fonts().interface),
              ...textStyle(type("body")),
            }}
          />
          <View
            role="button"
            accessibilityLabel={uiText("close")}
            onPress={props.onClose}
            focusVisibleStyle={focusRing(c(), "inset")}
            style={{ cursor: "pointer" }}
          >
            <Kbd keys="Esc" />
          </View>
        </View>
        <SmoothScroll
          style={{ maxHeight: switcherMaxListHeight }}
          scrollbar={false}
          ref={(node) => {
            listRef = node;
          }}
          onScroll={(event) => {
            scrollY = event.offset.y;
          }}
        >
          <If
            when={filtered().length > 0}
            else={
              <View style={{ padding: space[20] }}>
                <Label variant="small" tone="muted">
                  {uiText("commandSwitcherEmpty")}
                </Label>
              </View>
            }
          >
            <Each of={filtered()} key={(item) => item.id}>
              {(item, index) => {
                const selected = () => index() === activeIndex();
                const showHeading = () =>
                  index() === 0 ||
                  filtered()[index() - 1]?.group !== item().group;
                return (
                  <View>
                    <If when={showHeading()}>
                      <View
                        style={{
                          ...row,
                          height: sectionHeight,
                          paddingHorizontal: space[12],
                          backgroundColor: c().canvas,
                        }}
                      >
                        <Label
                          variant="caption"
                          tone="muted"
                          tracking="caps"
                          style={{ textTransform: "uppercase" }}
                        >
                          {item().group}
                        </Label>
                      </View>
                    </If>
                    <View
                      testID={`command-item-${item().id}`}
                      role="button"
                      accessibilityLabel={item().label}
                      accessibilityState={{ selected: selected() }}
                      onMouseEnter={() => activeIndex.set(index())}
                      onPress={() => execute(item())}
                      focusVisibleStyle={focusRing(c(), "inset")}
                      style={{
                        ...row,
                        height: switcherRowHeight,
                        marginHorizontal: space[8],
                        paddingHorizontal: space[12],
                        borderRadius: radius.md,
                        gap: space[8],
                        backgroundColor: selected() ? c().selected : c().canvas,
                        cursor: "pointer",
                      }}
                    >
                      <Icon
                        name={item().icon}
                        size={icon.sm}
                        tone={selected() ? "blue" : "muted"}
                      />
                      <If when={item().mono}>
                        {(code) => (
                          <MonoChip text={code()} accent={selected()} />
                        )}
                      </If>
                      <View style={{ flex: 1, minWidth: 0, gap: space[2] }}>
                        <Label
                          variant="small"
                          weight={selected() ? weight.strong : weight.regular}
                          tone={selected() ? "ink" : "mutedInk"}
                          lines={1}
                        >
                          {item().label}
                        </Label>
                        <If when={item().detail}>
                          {(detail) => (
                            <Label variant="caption" tone="muted" lines={1}>
                              {detail()}
                            </Label>
                          )}
                        </If>
                      </View>
                      <If when={selected()}>
                        <Kbd keys="⏎" />
                      </If>
                    </View>
                  </View>
                );
              }}
            </Each>
          </If>
        </SmoothScroll>
        <View
          style={{
            ...row,
            gap: space[8],
            height: control.lg,
            paddingHorizontal: space[12],
            borderTopWidth: border.hair,
            borderColor: c().border,
            backgroundColor: c().surface,
          }}
        >
          <Kbd keys="↑ ↓" />
          <Label variant="caption" tone="muted">
            {uiText("commandPickerMove")}
          </Label>
          <Kbd keys="⏎" />
          <Label variant="caption" tone="muted">
            {uiText("commandPickerOpen")}
          </Label>
          <View style={{ flex: 1 }} />
          <Kbd keys="Esc" />
          <Label variant="caption" tone="muted">
            {uiText("close")}
          </Label>
        </View>
      </View>
    </Modal>
  );
}
