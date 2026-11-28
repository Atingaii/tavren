import type { RoutineSummary } from "@eta/client-contracts";
import type { ViewRef } from "nsh";
import type { Layout } from "../components";
import type { ChatListProps } from "./chat-list";
import type { Destination, Navigation } from "./routes";
import { signal, View } from "nsh";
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
  TavrenMark,
} from "../components";
import { pickerTarget } from "../components/element-picker";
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
import { taskNeedsAttention } from "../pages/tasks/status";
import { useHost } from "../services/host";
import { CaptainCard, RailCaptain } from "./captain";
import { ChatList } from "./chat-list";
import { RailButton } from "./rail-controls";
import { primarySections, secondarySections } from "./routes";

/** A destination: a row in the wide sidebar, a cell in the tablet rail, a tab on a phone (the
 * tab bar's height inside its top border). */
const itemHeight = {
  wide: 32,
  /** A section edge to edge in the sidebar, as tall as its header. */
  flush: space[40],
  rail: 48,
  phone: sizes.phoneNav - border.hair,
} as const;
/** Five tabs across a phone. */
const phoneItemWidth = "20%";
/** An unread count over a rail or tab icon. */
const badgeHeight = 16;
const footerHeight = 36;
/** Negative right margin to align a centered icon-only button's glyph with `space[16]`. */
const collapseButtonRightInset = -(control.md - icon.md) / 2;

export function NavItem(props: {
  item: Destination;
  selected: boolean;
  layout: Layout;
  count?: number;
  /** Edge to edge with a divider on that side: the sidebar's sections
   * (under them, like the rows below) and Settings (over it, at the foot). */
  flush?: "top" | "bottom";
  /** One step down: the section rows under the wordmark, not Settings. */
  compact?: boolean;
  /** Subtle secondary entry under Operations. */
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
          ? props.compact
            ? space[32]
            : props.flush
              ? itemHeight.wide
              : itemHeight.wide
          : phone()
            ? itemHeight.phone
            : itemHeight.rail,
        ...(wide()
          ? { marginHorizontal: space[8] }
          : { width: phone() ? phoneItemWidth : "100%" }),
        flexShrink: 0,
        paddingHorizontal: wide() ? space[8] : 0,
        borderRadius: wide() ? radius.sm : 0,
        gap: wide() ? space[8] : space[4],
        backgroundColor:
          props.selected && !phone() ? c().selected : "transparent",
        cursor: "pointer",
      }}
    >
      <Icon
        name={props.item[2]}
        size={
          wide()
            ? props.compact
              ? icon.sm
              : icon.md
            : phone()
              ? icon.lg
              : icon.md
        }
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
        variant={wide() ? (props.compact ? "small" : "body") : "caption"}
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
          variant={wide() ? "caption" : "caption"}
          tone={wide() ? "warningInk" : "buttonInk"}
          weight={wide() ? weight.strong : weight.regular}
          style={
            wide()
              ? {
                  paddingHorizontal: space[8],
                  paddingVertical: space[1],
                  borderRadius: radius.full,
                  backgroundColor: c().warningFill,
                }
              : {
                  position: "absolute",
                  height: badgeHeight,
                  minWidth: badgeHeight,
                  borderRadius: radius.full,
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

export function DesktopSidebar(
  props: Navigation &
    Omit<ChatListProps, "layout"> & {
      collapsed: boolean;
      onToggle: () => void;
      onDelegation?: () => void;
    },
) {
  const text = useText();
  const c = colors();
  const host = useHost();
  const opsOpen = signal(false);
  const secondaryActive = () =>
    props.page === "routines" || props.page === "plugins";
  const opsExpanded = () => opsOpen() || secondaryActive();
  const taskAttention = () => host.tasks().filter(taskNeedsAttention).length;
  const requirementAttention = () =>
    host.requirements().filter((item) => item.status === "in_review").length;
  const routineAlerts = () =>
    host
      .list<RoutineSummary>("routines")
      .reduce((sum, item) => sum + item.unseenFailures, 0);
  let focusToggle = false;
  function toggleSidebar() {
    focusToggle = true;
    props.onToggle();
  }
  function attachToggle(node: ViewRef | null) {
    if (!node || !focusToggle) return;
    focusToggle = false;
    node.focus();
  }
  return (
    <View
      testID="desktop-sidebar"
      style={{
        width: props.collapsed ? sizes.rail : paneWidth("sidebar"),
        height: "100%",
        flexShrink: 0,
        borderRightWidth: 1,
        borderColor: c().border,
        backgroundColor: c().surface,
      }}
    >
      <View
        style={{
          ...row,
          justifyContent: props.collapsed ? "center" : "space-between",
          height: space[40],
          paddingHorizontal: props.collapsed ? space[4] : space[16],
          borderBottomWidth: 1,
          borderColor: c().border,
          flexShrink: 0,
        }}
      >
        <If when={props.collapsed}>
          <RailButton
            label={text("expandSidebar")}
            icon="sidebar"
            size={control.md}
            iconSize={icon.md}
            expanded={false}
            attach={attachToggle}
            onPress={toggleSidebar}
          />
        </If>
        <If when={!props.collapsed}>
          <View
            style={{
              ...row,
              width: "100%",
              justifyContent: "space-between",
            }}
          >
            <View
              testID="sidebar-brand-mark"
              accessibilityLabel={`${text("workbench")} · ${text("brandSubtitle")}`}
              style={{ ...row, gap: space[8], minWidth: 0, flex: 1 }}
            >
              <TavrenMark size={icon.md} />
              <Label
                variant="body"
                weight={weight.strong}
                tracking="tight"
                tone="ink"
                lines={1}
              >
                {text("workbench")}
              </Label>
            </View>
            <RailButton
              label={text("collapseSidebar")}
              icon="sidebar"
              size={control.md}
              iconSize={icon.md}
              iconTestID="sidebar-collapse-icon"
              expanded
              style={{ marginRight: collapseButtonRightInset }}
              attach={attachToggle}
              onPress={toggleSidebar}
            />
          </View>
        </If>
      </View>
      <If
        when={props.collapsed}
        else={
          <CaptainCard
            selected={props.page === "captain"}
            onPress={() => props.onNavigate("captain")}
          />
        }
      >
        <RailCaptain
          selected={props.page === "captain"}
          onPress={() => props.onNavigate("captain")}
        />
      </If>
      <View
        web={{ element: "nav" }}
        accessibilityLabel={`${text("workbench")} · ${text("brandSubtitle")}`}
        style={{
          flexShrink: 0,
          ...(props.collapsed
            ? {
                alignItems: "center",
                paddingVertical: space[8],
                gap: space[4],
                borderBottomWidth: 1,
                borderColor: c().border,
              }
            : {
                paddingTop: space[8],
                paddingBottom: space[8],
                gap: space[2],
              }),
        }}
      >
        <If when={!props.collapsed}>
          <View
            style={{
              ...row,
              height: space[24],
              paddingHorizontal: space[16],
            }}
          >
            <Caption text={text("workspaceSection")} />
          </View>
        </If>
        <Each of={primarySections}>
          {(item) => (
            <If
              when={props.collapsed}
              else={
                <NavItem
                  item={item()}
                  layout="desktop"
                  compact
                  selected={props.page === item()[0]}
                  count={
                    item()[0] === "tasks"
                      ? taskAttention()
                      : item()[0] === "requirements"
                        ? requirementAttention()
                        : 0
                  }
                  onPress={() => props.onNavigate(item()[0])}
                />
              }
            >
              <RailButton
                label={text(item()[1])}
                icon={item()[2]}
                selected={props.page === item()[0]}
                count={
                  item()[0] === "tasks"
                    ? taskAttention()
                    : item()[0] === "requirements"
                      ? requirementAttention()
                      : 0
                }
                onPress={() => props.onNavigate(item()[0])}
              />
            </If>
          )}
        </Each>
      </View>
      <ChatList
        layout="desktop"
        collapsed={props.collapsed}
        selected={props.selected}
        onConversation={props.onConversation}
        onCreate={props.onCreate}
        onArchived={props.onArchived}
      />
      <If when={!props.collapsed}>
        <View
          style={{
            flexShrink: 0,
            borderTopWidth: 1,
            borderColor: c().border,
            paddingVertical: space[4],
            gap: space[2],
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
              marginHorizontal: space[8],
              paddingHorizontal: space[8],
              borderRadius: radius.sm,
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
          </If>
        </View>
      </If>
      <If
        when={props.collapsed}
        else={
          <View
            style={{
              flexShrink: 0,
              borderTopWidth: 1,
              borderColor: c().border,
              paddingVertical: space[8],
            }}
          >
            <NavItem
              item={["settings", "settings", "settings"]}
              layout="desktop"
              flush="top"
              selected={props.page === "settings"}
              onPress={() => props.onNavigate("settings")}
            />
          </View>
        }
      >
        <View
          style={{
            paddingVertical: space[4],
            gap: space[4],
            alignItems: "center",
            flexShrink: 0,
            borderTopWidth: 1,
            borderColor: c().border,
          }}
        >
          <Each of={secondarySections}>
            {(item) => (
              <RailButton
                label={text(item()[1])}
                icon={item()[2]}
                selected={props.page === item()[0]}
                onPress={() => props.onNavigate(item()[0])}
              />
            )}
          </Each>
          <View
            style={{
              height: footerHeight,
              width: "100%",
              justifyContent: "center",
              alignItems: "center",
              borderTopWidth: 1,
              borderColor: c().border,
            }}
          >
            <RailButton
              label={text("settings")}
              icon="settings"
              selected={props.page === "settings"}
              onPress={() => props.onNavigate("settings")}
            />
          </View>
        </View>
      </If>
      <If when={!props.collapsed}>
        <PaneHandle pane="sidebar" />
      </If>
    </View>
  );
}
