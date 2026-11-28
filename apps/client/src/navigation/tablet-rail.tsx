import type { Navigation } from "./routes";
import { View } from "nsh";
import { colors, focusRing, sizes } from "../components";
import { StatusDot } from "../components/status-dot";
import { avatar, border, space } from "../components/tokens";
import { useText } from "../i18n";
import { taskNeedsAttention } from "../pages/tasks/status";
import { useHost } from "../services/host";
import { captainAttentionCount, CaptainFace } from "./captain";
import { tabletSections } from "./routes";
import { NavItem } from "./sidebar";

const captainHeight = 56;

export function TabletRail(props: Navigation) {
  const text = useText();
  const c = colors();
  const host = useHost();
  const taskAttention = () => host.tasks().filter(taskNeedsAttention).length;
  const requirementAttention = () =>
    host.requirements().filter((item) => item.status === "in_review").length;
  const captainWaiting = () => captainAttentionCount(host);
  const moreSelected = () =>
    props.page === "more" ||
    props.page === "routines" ||
    props.page === "plugins" ||
    props.page === "pending";
  return (
    <View
      web={{ element: "nav" }}
      accessibilityLabel={`${text("workbench")} · ${text("brandSubtitle")}`}
      style={{
        width: sizes.rail,
        height: "100%",
        flexShrink: 0,
        padding: space[4],
        gap: space[4],
        borderRightWidth: 1,
        borderColor: c().border,
        backgroundColor: c().surface,
      }}
    >
      <View
        role="button"
        accessibilityLabel={text("captain")}
        accessibilityState={{ selected: props.page === "captain" }}
        onPress={() => props.onNavigate("captain")}
        hoverStyle={{ backgroundColor: c().selected }}
        focusVisibleStyle={focusRing(c(), "inset")}
        style={{
          position: "relative",
          height: captainHeight,
          borderLeftWidth: props.page === "captain" ? border.thick : 0,
          borderLeftColor: props.page === "captain" ? c().blue : "transparent",
          backgroundColor:
            props.page === "captain" ? c().selected : "transparent",
          alignItems: "center",
          justifyContent: "center",
          cursor: "pointer",
        }}
      >
        <CaptainFace size={avatar.lg} />
        <If when={captainWaiting() > 0 || host.captain()?.status === "working"}>
          <View style={{ position: "absolute", top: 6, right: 6 }}>
            <StatusDot color={captainWaiting() > 0 ? c().warning : c().blue} />
          </View>
        </If>
      </View>
      <Each of={tabletSections}>
        {(item) => (
          <NavItem
            item={item()}
            layout="tablet"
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
        )}
      </Each>
      <View style={{ flex: 1 }} />
      <View
        style={{
          borderTopWidth: 1,
          borderColor: c().border,
          paddingBottom: space[8],
          paddingTop: space[4],
          gap: space[4],
        }}
      >
        <NavItem
          item={["more", "more", "more"]}
          layout="tablet"
          selected={moreSelected()}
          onPress={() => props.onNavigate("more")}
        />
        <NavItem
          item={["settings", "settings", "settings"]}
          layout="tablet"
          selected={props.page === "settings"}
          onPress={() => props.onNavigate("settings")}
        />
      </View>
    </View>
  );
}
