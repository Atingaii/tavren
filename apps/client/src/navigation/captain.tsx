import type { CaptainOperationView } from "@eta/client-contracts";
import { View } from "nsh";
import { colors, focusRing, Label, row } from "../components";
import { AgentFace } from "../components/agent-face";
import { StatusDot } from "../components/status-dot";
import { avatar, radius, space, weight } from "../components/tokens";
import { uiText, useText } from "../i18n";
import { captainReadiness } from "../pages/chat/captain-readiness";
import { messageTime } from "../pages/chat/message-time";
import { taskNeedsAttention } from "../pages/tasks/status";
import { useHost } from "../services/host";
import { CaptainContextRing } from "./captain-context-ring";

/** Captain's primary anchor row in the desktop sidebar. */
const cardHeight = 56;
/** Captain atop the collapsed rail: its face and its name. */
const railCaptainHeight = 80;
/** Attention pill height inside CaptainCard and RailCaptain. */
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
    working() ? c().blue : isSetup() ? c().warning : c().faint;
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
      style={{
        paddingHorizontal: space[8],
        paddingTop: space[8],
        paddingBottom: space[4],
        flexShrink: 0,
      }}
    >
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
          paddingHorizontal: space[8],
          paddingVertical: space[8],
          gap: space[4],
          borderWidth: 1,
          borderRadius: radius.md,
          borderColor: props.selected ? c().blue : c().border,
          backgroundColor: props.selected ? c().canvas : c().canvas,
          cursor: "pointer",
        }}
      >
        <View style={{ ...row, gap: space[8] }}>
          <CaptainFace size={avatar.sm} />
          <Label
            variant="body"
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
                  paddingHorizontal: space[8],
                  borderRadius: radius.full,
                  backgroundColor: c().warningFill,
                  flexShrink: 0,
                }}
              >
                <Label
                  variant="caption"
                  tone="warningInk"
                  weight={weight.strong}
                >
                  {attention()}
                </Label>
              </View>
            </If>
          </View>
        </If>
      </View>
    </View>
  );
}

export function RailCaptain(props: { selected: boolean; onPress: () => void }) {
  const c = colors();
  const text = useText();
  const host = useHost();
  const attention = () => captainAttentionCount(host);
  return (
    <View
      style={{
        height: railCaptainHeight,
        flexShrink: 0,
        alignItems: "center",
        paddingTop: space[8],
        borderBottomWidth: 1,
        borderColor: c().border,
      }}
    >
      <View
        role="button"
        accessibilityLabel={text("captain")}
        accessibilityState={{ selected: props.selected }}
        onPress={props.onPress}
        hoverStyle={{ backgroundColor: c().selected }}
        focusVisibleStyle={focusRing(c(), "inset")}
        style={{
          position: "relative",
          width: space[48],
          height: space[64],
          alignItems: "center",
          gap: space[2],
          borderRadius: radius.md,
          backgroundColor: props.selected ? c().selected : "transparent",
          cursor: "pointer",
        }}
      >
        <CaptainContextRing>
          {/* design-value: sized to sit inside its 44px context ring */}
          <CaptainFace size={36} />
        </CaptainContextRing>
        <Label
          variant="caption"
          weight={props.selected ? weight.strong : weight.regular}
        >
          {text("captain")}
        </Label>
        <If when={attention() > 0}>
          <View
            style={{
              position: "absolute",
              top: 2,
              right: 2,
              height: badgeHeight,
              minWidth: badgeHeight,
              paddingHorizontal: space[2],
              alignItems: "center",
              justifyContent: "center",
              borderRadius: radius.full,
              backgroundColor: c().warning,
            }}
          >
            <Label variant="caption" tone="buttonInk">
              {attention()}
            </Label>
          </View>
        </If>
      </View>
    </View>
  );
}
