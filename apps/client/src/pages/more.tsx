import type { CaptainOperationView } from "@eta/client-contracts";
import type { Layout } from "../components";
import type { IconName } from "../components/icons";
import type { Page } from "../navigation/routes";
import { View } from "nsh";
import {
  colors,
  focusRing,
  grow,
  Header,
  Icon,
  Label,
  row,
} from "../components";
import { icon, space, weight } from "../components/tokens";
import { useText } from "../i18n";
import { taskNeedsAttention } from "../pages/tasks/status";
import { useHost } from "../services/host";

const rowHeight = 56;

export function More(props: {
  layout: Layout;
  onNavigate: (page: Page) => void;
  onSettings: () => void;
  onDelegation?: () => void;
}) {
  const text = useText();
  const host = useHost();
  const waiting = () =>
    host.pending().length +
    host.tasks().filter(taskNeedsAttention).length +
    host
      .list<CaptainOperationView>("captain", "operations")
      .filter((op) => op.requiresApproval && op.status === "pending").length;
  return (
    <View style={{ ...grow, backgroundColor: colors()().canvas }}>
      <Header title={text("more")} layout={props.layout} />
      <MoreRow
        title={text("knowledge")}
        icon="book"
        onPress={() => props.onNavigate("knowledge")}
      />
      <MoreRow
        title={text("pending")}
        icon="bell"
        count={waiting()}
        onPress={() => props.onNavigate("pending")}
      />
      <MoreRow
        title={text("routines")}
        icon="routines"
        onPress={() => props.onNavigate("routines")}
      />
      <MoreRow
        title={text("plugins")}
        icon="plugins"
        onPress={() => props.onNavigate("plugins")}
      />
      <If when={props.onDelegation && host.can("workbenchPolicy.get")}>
        <MoreRow
          title={text("delegation")}
          icon="lock"
          onPress={() => props.onDelegation?.()}
        />
      </If>
      <MoreRow
        title={text("settings")}
        icon="settings"
        onPress={props.onSettings}
      />
    </View>
  );
}

function MoreRow(props: {
  title: string;
  icon: IconName;
  count?: number;
  onPress: () => void;
}) {
  const c = colors();
  return (
    <View
      role="button"
      accessibilityLabel={props.title}
      onPress={props.onPress}
      hoverStyle={{ backgroundColor: c().selected }}
      activeStyle={{ backgroundColor: c().selected }}
      focusVisibleStyle={focusRing(c(), "inset")}
      style={{
        ...row,
        height: rowHeight,
        paddingLeft: space[16],
        paddingRight: space[12],
        gap: space[12],
        borderBottomWidth: 1,
        borderColor: c().border,
        cursor: "pointer",
      }}
    >
      <View
        style={{
          width: space[20],
          height: space[20],
          alignItems: "center",
          justifyContent: "center",
          flexShrink: 0,
        }}
      >
        <Icon name={props.icon} size={icon.md} />
      </View>
      <Label style={{ flex: 1 }}>{props.title}</Label>
      <If when={(props.count ?? 0) > 0}>
        <Label
          variant="caption"
          tone="warningInk"
          weight={weight.strong}
          style={{
            paddingHorizontal: space[8],
            paddingVertical: space[2],
            backgroundColor: c().warningFill,
          }}
        >
          {props.count}
        </Label>
      </If>
      <Icon name="right" size={icon.md} tone="muted" />
    </View>
  );
}
