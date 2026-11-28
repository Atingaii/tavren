import type { CaptainOperationView } from "@eta/client-contracts";
import { View } from "nsh";
import { colors, focusRing, Label, row } from "../components";
import { AgentFace } from "../components/agent-face";
import { StatusDot } from "../components/status-dot";
import { avatar, border, radius, space, weight } from "../components/tokens";
import { uiText, useText } from "../i18n";
import { captainReadiness } from "../pages/chat/captain-readiness";
import { messageTime } from "../pages/chat/message-time";
import { taskNeedsAttention } from "../pages/tasks/status";
import { useHost } from "../services/host";

/** Captain's compact anchor row. */
const cardHeight = 48;
/** Attention badge height inside CaptainCard. */
const badgeHeight = 16;

export function captainAttentionCount(host: ReturnType<typeof useHost>) {
  return (
    host.pending().length +
    host
      .list<CaptainOperationView>("captain", "operations")
      .filter((op) => op.requiresApproval && op.status === "pending").length +
    host.tasks().filter(taskNeedsAttention).length
  );
}

export function CaptainFace(props: { size: number }) {
  const host = useHost();
  return <AgentFace id={host.captain()?.id ?? "Captain"} size={props.size} />;
}

export function CaptainCard(props: {
  selected?: boolean;
  onPress: () => void;
}) {
  const text = useText();
  const host = useHost();
  const c = colors();
  const working = () => host.captain()?.status === "working";
  const lastReply = () => host.captainConversation()?.lastMessageAt;
  const attention = () => captainAttentionCount(host);
  const readiness = () => captainReadiness(host);
  const isSetup = () =>
    readiness().phase === "needs_model" ||
    readiness().phase === "needs_project";
  const statusDotColor = () =>
    working() ? c().blue : isSetup() ? c().warning : c().green;
  const statusTone = () =>
    working()
      ? ("blue" as const)
      : isSetup()
        ? ("warningInk" as const)
        : ("muted" as const);
  const statusText = () =>
    working()
      ? text("working")
      : readiness().phase === "loading"
        ? text("captainStatusChecking")
        : readiness().phase === "needs_model"
          ? text("captainStatusSetup")
          : readiness().phase === "needs_project"
            ? text("captainStatusNoProject")
            : text("idle");
  const subtitleText = () =>
    readiness().phase === "loading"
      ? text("captainCheckingShort")
      : readiness().phase === "ready"
        ? lastReply()
          ? uiText("captainLastReply", {
              time: messageTime(lastReply()!, false),
            })
          : text("captainNoConversation")
        : "";
  return (
    <View
      role="button"
      accessibilityLabel={text("captain")}
      accessibilityState={{ selected: props.selected }}
      onPress={() => props.onPress()}
      hoverStyle={{ backgroundColor: c().selected }}
      focusVisibleStyle={focusRing(c(), "inset")}
      style={{
        minHeight: subtitleText() || attention() > 0 ? cardHeight : space[40],
        flexShrink: 0,
        paddingLeft: props.selected ? space[12] - border.thick : space[12],
        paddingRight: space[12],
        paddingVertical: space[8],
        gap: space[4],
        borderLeftWidth: props.selected ? border.thick : 0,
        borderLeftColor: props.selected ? c().blue : "transparent",
        borderBottomWidth: 1,
        borderColor: c().border,
        backgroundColor: props.selected ? c().selected : c().surface,
        cursor: "pointer",
      }}
    >
      <View style={{ ...row, gap: space[8] }}>
        <CaptainFace size={avatar.sm} />
        <Label
          variant="small"
          weight={weight.strong}
          lines={1}
          style={{ flex: 1 }}
        >
          {text("captain")}
        </Label>
        <View style={{ ...row, gap: space[4], flexShrink: 0 }}>
          <StatusDot color={statusDotColor()} />
          <Label variant="caption" tone={statusTone()}>
            {statusText()}
          </Label>
        </View>
      </View>
      <If when={subtitleText() || attention() > 0}>
        <View style={{ ...row, gap: space[8] }}>
          <Label variant="caption" tone="muted" lines={1} style={{ flex: 1 }}>
            {subtitleText()}
          </Label>
          <If when={attention() > 0}>
            <View
              style={{
                ...row,
                height: badgeHeight,
                paddingHorizontal: space[4],
                borderRadius: radius.sm,
                backgroundColor: c().warningFill,
                flexShrink: 0,
              }}
            >
              <Label
                variant="caption"
                tone="warningInk"
                weight={weight.strong}
                mono
              >
                {attention()}
              </Label>
            </View>
          </If>
        </View>
      </If>
    </View>
  );
}
