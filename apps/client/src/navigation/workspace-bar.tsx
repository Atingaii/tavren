import type { ViewRef } from "nsh";
import type { Page } from "./routes";
import { keymap, View } from "nsh";
import {
  Button,
  colors,
  focusRing,
  Icon,
  Label,
  row,
  sizes,
  TavrenMark,
} from "../components";
import { StatusDot } from "../components/status-dot";
import {
  border,
  control,
  icon,
  radius,
  space,
  weight,
} from "../components/tokens";
import { useText } from "../i18n";
import { captainReadiness } from "../pages/chat/captain-readiness";
import { taskNeedsAttention } from "../pages/tasks/status";
import { useHost } from "../services/host";
import { Kbd } from "../ui";
import { captainAttentionCount } from "./captain";
import { primarySections } from "./routes";

/**
 * Compact edge-to-edge desktop workspace strip:
 * - Left: navigator toggle (`⌘\`) + Tavren original mark
 * - Center-left: discrete top-level workspace tabs (Captain, Requirements, Tasks, Knowledge)
 * - Right: genuine `⌘K` / `Ctrl+K` command switcher trigger + Settings (`⌘,`)
 */
export function DesktopWorkspaceBar(props: {
  page: Page;
  settingsOpen: boolean;
  collapsed: boolean;
  onNavigate: (page: Page) => void;
  onToggleSidebar: () => void;
  onOpenSwitcher: () => void;
  attachToggle?: (node: ViewRef | null) => void;
}) {
  const c = colors();
  const text = useText();
  const host = useHost();

  const captainAttention = () => captainAttentionCount(host);
  const captainWorking = () => host.captain()?.status === "working";
  const readiness = () => captainReadiness(host);
  const captainSetup = () =>
    readiness().phase === "needs_model" ||
    readiness().phase === "needs_project";
  const captainDotColor = () =>
    captainWorking()
      ? c().blue
      : captainSetup() || captainAttention() > 0
        ? c().warning
        : c().green;

  const taskAttention = () => host.tasks().filter(taskNeedsAttention).length;
  const requirementAttention = () =>
    host.requirements().filter((item) => item.status === "in_review").length;

  const sidebarToggleLabel = () =>
    text(props.collapsed ? "expandSidebar" : "collapseSidebar");
  const switcherShortcut = keymap.label("mod+k");

  return (
    <View
      testID="desktop-workspace-bar"
      web={{ element: "nav" }}
      accessibilityLabel={`${text("workbench")} · ${text("workspaceSection")}`}
      style={{
        ...row,
        height: sizes.workspaceBar,
        flexShrink: 0,
        alignItems: "stretch",
        borderBottomWidth: 1,
        borderColor: c().border,
        backgroundColor: c().surface,
      }}
    >
      <View
        style={{
          ...row,
          paddingLeft: space[8],
          paddingRight: space[12],
          gap: space[8],
          borderRightWidth: 1,
          borderColor: c().border,
          flexShrink: 0,
        }}
      >
        <Button
          controlRef={(node) => props.attachToggle?.(node)}
          label={sidebarToggleLabel()}
          tooltip={sidebarToggleLabel()}
          icon="sidebar"
          iconOnly
          tone="ghost"
          size={control.sm}
          iconSize={icon.md}
          iconTestID="sidebar-collapse-icon"
          expanded={!props.collapsed}
          labelTone={props.collapsed ? "muted" : "mutedInk"}
          hoverTone="ink"
          onPress={props.onToggleSidebar}
        />
        <View
          testID="sidebar-brand-mark"
          accessibilityLabel={`${text("workbench")} · ${text("brandSubtitle")}`}
          style={{ ...row, gap: space[8], flexShrink: 0 }}
        >
          <TavrenMark size={icon.md} />
          <Label
            variant="small"
            weight={weight.strong}
            tracking="tight"
            tone="ink"
            lines={1}
          >
            {text("workbench")}
          </Label>
        </View>
      </View>

      <View
        role="tablist"
        style={{
          ...row,
          alignItems: "stretch",
          flexShrink: 1,
          minWidth: 0,
        }}
      >
        <WorkspaceTab
          testID="workspace-tab-captain"
          label={text("captain")}
          selected={props.page === "captain" && !props.settingsOpen}
          dotColor={captainDotColor()}
          count={captainAttention()}
          onPress={() => props.onNavigate("captain")}
        />
        <Each of={primarySections}>
          {(item) => (
            <WorkspaceTab
              testID={`workspace-tab-${item()[0]}`}
              label={text(item()[1])}
              icon={item()[2]}
              selected={props.page === item()[0] && !props.settingsOpen}
              count={
                item()[0] === "tasks"
                  ? taskAttention()
                  : item()[0] === "requirements"
                    ? requirementAttention()
                    : 0
              }
              onPress={() => props.onNavigate(item()[0])}
            />
          )}
        </Each>
      </View>

      <View style={{ flex: 1, minWidth: space[8] }} />

      <View
        style={{
          ...row,
          paddingRight: space[12],
          gap: space[8],
          flexShrink: 0,
        }}
      >
        <View
          testID="command-switcher-trigger"
          role="button"
          accessibilityLabel={text("commandSwitcher")}
          onPress={props.onOpenSwitcher}
          hoverStyle={{
            backgroundColor: c().selected,
            borderColor: c().strong,
          }}
          focusVisibleStyle={focusRing(c(), "inset")}
          style={{
            ...row,
            height: control.sm,
            paddingHorizontal: space[8],
            gap: space[8],
            borderRadius: radius.sm,
            borderWidth: 1,
            borderColor: c().border,
            backgroundColor: c().canvas,
            cursor: "pointer",
          }}
        >
          <Icon name="search" size={icon.sm} tone="muted" />
          <Label variant="caption" tone="muted" lines={1}>
            {text("commandSwitcherShort")}
          </Label>
          <Kbd keys={switcherShortcut} />
        </View>
        <Button
          label={text("settings")}
          tooltip={text("settings")}
          icon="settings"
          tone={props.settingsOpen ? "plain" : "ghost"}
          selected={props.settingsOpen}
          size={control.sm}
          iconSize={icon.sm}
          labelVariant="caption"
          labelTone={props.settingsOpen ? "ink" : "mutedInk"}
          hoverTone="ink"
          style={{ paddingHorizontal: space[8] }}
          onPress={() => props.onNavigate("settings")}
        />
      </View>
    </View>
  );
}

function WorkspaceTab(props: {
  testID?: string;
  label: string;
  icon?: Parameters<typeof Icon>[0]["name"];
  dotColor?: string;
  selected: boolean;
  count?: number;
  onPress: () => void;
}) {
  const c = colors();
  return (
    <View
      testID={props.testID}
      role="tab"
      accessibilityLabel={props.label}
      accessibilityState={{ selected: props.selected }}
      tooltip={props.label}
      onPress={props.onPress}
      hoverStyle={
        props.selected ? undefined : { backgroundColor: c().selected }
      }
      focusVisibleStyle={focusRing(c(), "inset")}
      style={{
        ...row,
        gap: space[8],
        paddingHorizontal: space[12],
        borderRightWidth: 1,
        borderRightColor: c().border,
        borderTopWidth: border.thick,
        borderTopColor: props.selected ? c().blue : "transparent",
        backgroundColor: props.selected ? c().canvas : "transparent",
        cursor: "pointer",
        flexShrink: 0,
      }}
    >
      <If when={props.dotColor}>{(color) => <StatusDot color={color()} />}</If>
      <If when={props.icon}>
        {(name) => (
          <Icon
            name={name()}
            size={icon.sm}
            tone={props.selected ? "blue" : "muted"}
          />
        )}
      </If>
      <Label
        variant="small"
        weight={props.selected ? weight.strong : weight.regular}
        tone={props.selected ? "ink" : "mutedInk"}
        lines={1}
      >
        {props.label}
      </Label>
      <If when={(props.count ?? 0) > 0}>
        <View
          style={{
            ...row,
            paddingHorizontal: space[4],
            paddingVertical: 1,
            borderRadius: radius.sm,
            backgroundColor: c().warningFill,
          }}
        >
          <Label
            variant="caption"
            tone="warningInk"
            weight={weight.strong}
            mono
          >
            {props.count}
          </Label>
        </View>
      </If>
    </View>
  );
}
