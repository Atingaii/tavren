import type { ViewRef } from "nsh";
import type { IconName } from "../components/icons";
import type { Navigation, Page } from "./routes";
import { computed, keymap, View } from "nsh";
import {
  Button,
  colors,
  focusRing,
  Icon,
  Label,
  row,
  TavrenMark,
} from "../components";
import { StatusDot } from "../components/status-dot";
import {
  border,
  control,
  icon,
  radius,
  shadow,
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

const railWidth = 56;
const commandWidth = 256;
const compactCountLimit = 99;

/** Global tools remain in place as the navigator and workspace change. */
export function DesktopWorkspaceBar(props: {
  settingsOpen: boolean;
  collapsed: boolean;
  onNavigate: (page: Page) => void;
  onToggleSidebar: () => void;
  onOpenSwitcher: () => void;
  attachToggle?: (node: ViewRef | null) => void;
}) {
  const c = colors();
  const text = useText();
  const toggleLabel = () =>
    text(props.collapsed ? "expandSidebar" : "collapseSidebar");

  return (
    <View
      testID="desktop-workspace-bar"
      role="toolbar"
      accessibilityLabel={text("workbench")}
      style={{
        ...row,
        height: control.touch,
        flexShrink: 0,
        backgroundColor: c().surface,
      }}
    >
      <View style={{ ...row, flex: 1, minWidth: 0, gap: space[12] }}>
        <View style={{ ...row, width: railWidth, justifyContent: "center" }}>
          <Button
            controlRef={(node) => props.attachToggle?.(node)}
            label={toggleLabel()}
            tooltip={toggleLabel()}
            icon="sidebar"
            iconOnly
            tone="ghost"
            size={control.lg}
            iconSize={icon.md}
            iconTestID="sidebar-collapse-icon"
            expanded={!props.collapsed}
            labelTone={props.collapsed ? "muted" : "mutedInk"}
            hoverTone="ink"
            onPress={props.onToggleSidebar}
          />
        </View>
        <View
          testID="sidebar-brand-mark"
          accessibilityLabel={`${text("workbench")} · ${text("brandSubtitle")}`}
          style={{ ...row, gap: space[8], flexShrink: 0 }}
        >
          <TavrenMark size={icon.lg} />
          <Label
            variant="small"
            weight={weight.strong}
            tracking="tight"
            lines={1}
          >
            {text("workbench")}
          </Label>
        </View>
      </View>

      <View
        testID="command-switcher-trigger"
        role="button"
        accessibilityLabel={text("commandSwitcher")}
        accessibilityState={{ hasPopup: true }}
        onPress={props.onOpenSwitcher}
        hoverStyle={{ borderColor: c().strong, backgroundColor: c().selected }}
        focusVisibleStyle={focusRing(c(), "inset")}
        style={{
          ...row,
          width: commandWidth,
          flexShrink: 1,
          height: control.lg,
          paddingHorizontal: space[12],
          gap: space[8],
          borderRadius: radius.md,
          borderWidth: border.hair,
          borderColor: c().border,
          backgroundColor: c().canvas,
          boxShadow: [shadow.float],
          cursor: "pointer",
        }}
      >
        <Icon name="search" size={icon.md} tone="muted" />
        <Label variant="small" tone="mutedInk" lines={1} style={{ flex: 1 }}>
          {text("commandSwitcherShort")}
        </Label>
        <Kbd keys={keymap.label("mod+k")} />
      </View>

      <View
        style={{
          ...row,
          flex: 1,
          minWidth: 0,
          paddingRight: space[12],
          justifyContent: "flex-end",
        }}
      >
        <Button
          label={text("settings")}
          tooltip={text("settings")}
          icon="settings"
          tone={props.settingsOpen ? "plain" : "ghost"}
          selected={props.settingsOpen}
          size={control.lg}
          iconSize={icon.md}
          labelVariant="small"
          labelTone={props.settingsOpen ? "ink" : "mutedInk"}
          hoverTone="ink"
          onPress={() => props.onNavigate("settings")}
        />
      </View>
    </View>
  );
}

/** The primary workspace destinations stay available with the project tree closed. */
export function DesktopWorkspaceRail(
  props: Navigation & { settingsOpen: boolean },
) {
  const c = colors();
  const text = useText();
  const host = useHost();
  const captainAttention = () => captainAttentionCount(host);
  const taskAttention = () => host.tasks().filter(taskNeedsAttention).length;
  const requirementAttention = () =>
    host.requirements().filter((item) => item.status === "in_review").length;
  const captainState = computed(() => {
    if (host.captain()?.status === "working")
      return { hint: text("working"), color: c().blue };
    const { phase } = captainReadiness(host);
    if (phase === "needs_model")
      return { hint: text("captainStatusSetup"), color: c().warning };
    if (phase === "needs_project")
      return { hint: text("captainStatusNoProject"), color: c().warning };
    return undefined;
  });
  const selected = (page: Page) => props.page === page && !props.settingsOpen;

  return (
    <View
      testID="desktop-workspace-rail"
      role="navigation"
      web={{ element: "nav" }}
      accessibilityLabel={text("workspaceSection")}
      style={{
        width: railWidth,
        flexShrink: 0,
        paddingHorizontal: space[8],
        paddingTop: space[4],
        paddingBottom: space[8],
        gap: space[8],
        backgroundColor: c().surface,
      }}
    >
      <WorkspaceDestination
        testID="workspace-tab-captain"
        label={text("captain")}
        hint={captainState()?.hint}
        iconName="captain"
        selected={selected("captain")}
        count={captainAttention()}
        dotColor={captainState()?.color}
        onPress={() => props.onNavigate("captain")}
      />
      <Each of={primarySections}>
        {(item) => (
          <WorkspaceDestination
            testID={`workspace-tab-${item()[0]}`}
            label={text(item()[1])}
            iconName={item()[2]}
            selected={selected(item()[0])}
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
  );
}

function WorkspaceDestination(props: {
  testID: string;
  label: string;
  hint?: string;
  iconName: IconName;
  dotColor?: string;
  selected: boolean;
  count: number;
  onPress: () => void;
}) {
  const c = colors();
  const count = () =>
    props.count > compactCountLimit ? `${compactCountLimit}+` : props.count;

  return (
    <View
      testID={props.testID}
      role="button"
      accessibilityLabel={props.label}
      accessibilityHint={props.count > 0 ? String(props.count) : props.hint}
      accessibilityState={{ current: props.selected ? "page" : false }}
      tooltip={
        props.count > 0
          ? `${props.label} (${props.count})`
          : props.hint
            ? `${props.label} · ${props.hint}`
            : props.label
      }
      onPress={props.onPress}
      hoverStyle={{
        backgroundColor: props.selected ? c().canvas : c().selected,
      }}
      focusVisibleStyle={focusRing(c(), "inset")}
      style={{
        height: control.touch,
        position: "relative",
        flexShrink: 0,
        alignItems: "center",
        justifyContent: "center",
        borderRadius: radius.md,
        borderWidth: border.hair,
        borderColor: props.selected ? c().border : "transparent",
        backgroundColor: props.selected ? c().canvas : "transparent",
        boxShadow: props.selected ? [shadow.float] : undefined,
        cursor: "pointer",
      }}
    >
      <Icon
        name={props.iconName}
        size={icon.lg}
        tone={props.selected ? "blue" : "mutedInk"}
      />
      <If when={props.selected}>
        <View
          style={{
            position: "absolute",
            top: space[12],
            bottom: space[12],
            left: 0,
            width: border.thick,
            backgroundColor: c().blue,
            borderRadius: radius.full,
          }}
        />
      </If>
      <If
        when={props.count > 0}
        else={
          <If when={props.dotColor}>
            {(color) => (
              <View
                style={{ position: "absolute", top: space[8], right: space[8] }}
              >
                <StatusDot color={color()} />
              </View>
            )}
          </If>
        }
      >
        <Label
          variant="caption"
          weight={weight.strong}
          tone="warningInk"
          mono
          style={{
            position: "absolute",
            top: space[2],
            right: space[2],
            paddingHorizontal: space[4],
            borderRadius: radius.full,
            backgroundColor: c().warningFill,
          }}
        >
          {count()}
        </Label>
      </If>
    </View>
  );
}
