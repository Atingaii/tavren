import type {
  CaptainAssignmentView,
  CaptainOperationView,
} from "@eta/client-contracts";
import { View } from "nsh";
import { colors, focusRing, Label, row } from "../../components";
import { StatusDot } from "../../components/status-dot";
import {
  border,
  control,
  radius,
  space,
  weight,
} from "../../components/tokens";
import { uiText } from "../../i18n";
import { useHost } from "../../services/host";
import { isActiveRunStatus } from "../tasks/run-log";

export type CaptainStripTarget = "activity" | "pending" | "tasks";

export interface CaptainLiveCounts {
  active: number;
  pending: number;
  review: number;
  blocked: number;
}

/** Real workbench telemetry derived strictly from live host state (never hardcoded). */
export function captainLiveCounts(
  host: ReturnType<typeof useHost>,
): CaptainLiveCounts {
  const tasks = host.tasks().filter((item) => !item.archivedAt);
  const activeAssignments = host
    .list<CaptainAssignmentView>("captain", "assignments")
    .filter(
      (item) => item.status === "dispatched" || item.status === "working",
    ).length;
  const activeTasks = tasks.filter(
    (item) =>
      item.status === "in_progress" ||
      (item.runStatus !== null && isActiveRunStatus(item.runStatus)),
  ).length;
  const pendingQuestions = host.pending().length;
  const pendingProposals = host
    .list<CaptainOperationView>("captain", "operations")
    .filter((op) => op.requiresApproval && op.status === "pending").length;
  const review = tasks.filter(
    (item) => item.status === "in_review" && !item.subtasks?.total,
  ).length;
  const blocked = tasks.filter(
    (item) => item.status === "blocked" || item.runStatus === "failed",
  ).length;
  return {
    active: activeAssignments + activeTasks,
    pending: pendingQuestions + pendingProposals,
    review,
    blocked,
  };
}

/**
 * Compact live status strip above Captain's transcript.
 * Renders only when real active work, pending decisions, reviews, or failures exist.
 */
export function CaptainStrip(props: {
  phone: boolean;
  onOpenSection: (section: CaptainStripTarget) => void;
}) {
  const host = useHost();
  const c = colors();
  const counts = () => captainLiveCounts(host);
  const visible = () => {
    const n = counts();
    return n.active + n.pending + n.review + n.blocked > 0;
  };

  return (
    <If when={visible()}>
      <View
        testID="captain-live-strip"
        style={{
          ...row,
          flexWrap: "wrap",
          gap: space[8],
          paddingHorizontal: props.phone ? space[12] : space[16],
          paddingVertical: space[8],
          borderBottomWidth: border.hair,
          borderColor: c().border,
          backgroundColor: c().surface,
          flexShrink: 0,
        }}
      >
        <If when={counts().pending > 0}>
          <StripChip
            dot={c().warning}
            phone={props.phone}
            tone="warningInk"
            label={uiText("captainChipPending", { count: counts().pending })}
            onPress={() => props.onOpenSection("pending")}
          />
        </If>
        <If when={counts().blocked > 0}>
          <StripChip
            dot={c().red}
            phone={props.phone}
            tone="red"
            label={uiText("captainChipBlocked", { count: counts().blocked })}
            onPress={() => props.onOpenSection("activity")}
          />
        </If>
        <If when={counts().review > 0}>
          <StripChip
            dot={c().warning}
            phone={props.phone}
            tone="warningInk"
            label={uiText("captainChipReview", { count: counts().review })}
            onPress={() => props.onOpenSection("activity")}
          />
        </If>
        <If when={counts().active > 0}>
          <StripChip
            dot={c().blue}
            phone={props.phone}
            tone="blue"
            label={uiText("captainChipActive", { count: counts().active })}
            onPress={() => props.onOpenSection("activity")}
          />
        </If>
      </View>
    </If>
  );
}

function StripChip(props: {
  dot: string;
  phone: boolean;
  tone: "blue" | "warningInk" | "red";
  label: string;
  onPress: () => void;
}) {
  const c = colors();
  return (
    <View
      role="button"
      accessibilityLabel={props.label}
      onPress={props.onPress}
      hoverStyle={{ borderColor: c().strong, backgroundColor: c().selected }}
      focusVisibleStyle={focusRing(c(), "inset")}
      style={{
        ...row,
        gap: space[8],
        paddingHorizontal: space[12],
        minHeight: props.phone ? control.touch : control.md,
        borderRadius: radius.full,
        borderWidth: border.hair,
        borderColor: c().border,
        backgroundColor: c().canvas,
        cursor: "pointer",
      }}
    >
      <StatusDot color={props.dot} />
      <Label variant="caption" tone={props.tone} weight={weight.strong}>
        {props.label}
      </Label>
    </View>
  );
}
