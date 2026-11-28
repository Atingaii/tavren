import type { ScrollRef } from "nsh";
import type {
  LiveRunnerMember,
  RunnerMember,
  RunnerTerminalOpenResult,
  RunnerTerminalReadResult,
} from "../../services/workbench-types";
import type {
  TerminalColor,
  TerminalRenderLine,
  TerminalSpan,
} from "./runner-terminal-emulator";
import { cleanup, effect, Scroll, signal, Text, untracked, View } from "nsh";
import {
  Button,
  Caption,
  colors,
  focusRing,
  Fonts,
  Label,
  monoFontFamily,
  row,
  SmoothScroll,
  textFaces,
} from "../../components";
import { StatusDot } from "../../components/status-dot";
import {
  border,
  control,
  opacity,
  space,
  weight,
} from "../../components/tokens";
import { uiText } from "../../i18n";
import { useHost } from "../../services/host";
import { problemText } from "../../services/problem-text";
import { Badge, Callout, CopyButton } from "../../ui";
import { TerminalEmulator } from "./runner-terminal-emulator";

type TerminalViewStatus =
  | "connecting"
  | "live"
  | "resyncing"
  | "closed"
  | "disconnected"
  | "error";

export type TerminalMemberOption = RunnerMember & {
  status?: LiveRunnerMember["status"];
};

const terminalViewportHeight = 320;
const terminalMinHeight = 160;
const pollActiveMs = 250;
const pollIdleMs = 600;
const resyncDelayMs = 300;
const maxAutoResets = 5;

function shortToken(value: string): string {
  return value.length > 22 ? `${value.slice(0, 12)}…${value.slice(-6)}` : value;
}

function resolveTerminalColor(
  color: TerminalColor | undefined,
  palette: ReturnType<ReturnType<typeof colors>>,
): string | undefined {
  if (!color) return undefined;
  if (color.kind === "rgb") {
    // design-value: ANSI 256/24-bit PTY SGR color from live terminal bytes
    return `rgb(${color.r}, ${color.g}, ${color.b})`;
  }
  // Map standard 16 ANSI indices to active Tavren palette tokens for light/dark legibility.
  switch (color.index) {
    case 0:
      return palette.ink;
    case 1:
    case 9:
      return palette.red;
    case 2:
    case 10:
      return palette.green;
    case 3:
    case 11:
      return palette.warning;
    case 4:
    case 12:
      return palette.blue;
    case 5:
    case 13:
      return palette.blue;
    case 6:
    case 14:
      return palette.blue;
    case 7:
    case 15:
      return palette.mutedInk;
    case 8:
      return palette.muted;
    default:
      return undefined;
  }
}

function statusBadgeMeta(status: TerminalViewStatus): {
  label: string;
  tone: "neutral" | "blue" | "green" | "warning" | "red";
} {
  switch (status) {
    case "connecting":
      return { label: uiText("runnerTerminalStatusConnecting"), tone: "blue" };
    case "live":
      return { label: uiText("runnerTerminalStatusLive"), tone: "green" };
    case "resyncing":
      return {
        label: uiText("runnerTerminalStatusResyncing"),
        tone: "warning",
      };
    case "closed":
      return { label: uiText("runnerTerminalStatusClosed"), tone: "neutral" };
    case "disconnected":
      return {
        label: uiText("runnerTerminalStatusDisconnected"),
        tone: "warning",
      };
    case "error":
      return { label: uiText("runnerTerminalStatusError"), tone: "red" };
  }
}

/**
 * Read-only live Runner member PTY terminal viewport.
 *
 * Lifecycle guarantees:
 * - Only opens & polls the currently selected `sessionId`.
 * - Closes the server-side `terminalId` on close, member switch, task switch, or unmount
 *   (including racing `openTerminal` promises that resolve after cancellation).
 * - Pauses cleanly when the host WebSocket goes offline and re-opens when online.
 * - Rebuilds cleanly from a fresh `openTerminal` snapshot when `readTerminal` signals `reset`.
 * - Never executes HTML, scripts, or OSC payloads from terminal bytes.
 */
export function RunnerTerminalPanel(props: {
  taskId: string;
  members: readonly TerminalMemberOption[];
  selectedSessionId: string;
  /** Suppresses redundant per-member session/thread caption when a single member row already shows it directly above. */
  hideMemberMeta?: boolean;
  onSelectSession: (sessionId: string) => void;
  onClose: () => void;
}) {
  const host = useHost();
  const c = colors();
  const fonts = Fonts();
  const type = textFaces();

  const emulator = new TerminalEmulator();
  const status = signal<TerminalViewStatus>("connecting");
  const errorText = signal("");
  const dimensions = signal<{ cols: number; rows: number } | undefined>(
    undefined,
  );
  const lines = signal<TerminalRenderLine[]>([]);
  const plainText = signal("");
  const followTail = signal(true);
  const reconnectTick = signal(0);

  let scrollRef: ScrollRef | undefined;
  let activeTerminalId: string | undefined;
  let cursor = 0;
  let generation = 0;
  let rapidResetCount = 0;
  let pollTimer: ReturnType<typeof setTimeout> | undefined;

  const selectedMember = () =>
    props.members.find(
      (member) => member.sessionId === props.selectedSessionId,
    );

  function syncBuffer() {
    lines.set(emulator.getLines());
    plainText.set(emulator.getPlainText());
    if (untracked(followTail)) {
      queueMicrotask(() => {
        scrollRef?.scrollToEnd?.({ animated: false });
      });
    }
  }

  function closeRemote(terminalId: string) {
    if (!terminalId) return;
    if (
      untracked(host.state).status !== "open" ||
      !host.can("runner.closeTerminal")
    ) {
      return;
    }
    void host.call("runner", "closeTerminal", { terminalId }).catch(() => {});
  }

  function teardown(closeServer: boolean) {
    generation += 1;
    clearTimeout(pollTimer);
    pollTimer = undefined;
    const id = activeTerminalId;
    activeTerminalId = undefined;
    cursor = 0;
    if (closeServer && id) closeRemote(id);
  }

  cleanup(() => {
    teardown(true);
  });

  function schedulePoll(
    myGen: number,
    taskId: string,
    sessionId: string,
    ms: number,
  ) {
    clearTimeout(pollTimer);
    pollTimer = setTimeout(() => {
      pollTimer = undefined;
      void pollOnce(myGen, taskId, sessionId);
    }, ms);
  }

  async function attachViewport(
    myGen: number,
    taskId: string,
    sessionId: string,
    resyncing: boolean,
  ) {
    if (myGen !== generation) return;
    status.set(resyncing ? "resyncing" : "connecting");
    errorText.set("");
    try {
      const opened = await host.call<RunnerTerminalOpenResult>(
        "runner",
        "openTerminal",
        { taskId, sessionId },
      );
      if (myGen !== generation) {
        // Closed or switched while opening: release the host viewport slot immediately.
        closeRemote(opened.terminalId);
        return;
      }
      activeTerminalId = opened.terminalId;
      cursor = opened.cursor;
      dimensions.set({ cols: opened.cols, rows: opened.rows });
      emulator.reset(opened.cols, opened.rows);
      emulator.writeBase64(opened.snapshot);
      syncBuffer();
      status.set("live");
      schedulePoll(myGen, taskId, sessionId, pollActiveMs);
    } catch (problem) {
      if (myGen !== generation) return;
      if (untracked(host.state).status !== "open") {
        status.set("disconnected");
        return;
      }
      errorText.set(problemText(problem));
      status.set("error");
    }
  }

  async function pollOnce(myGen: number, taskId: string, sessionId: string) {
    if (myGen !== generation) return;
    const terminalId = activeTerminalId;
    if (!terminalId) return;
    if (untracked(host.state).status !== "open") {
      activeTerminalId = undefined;
      status.set("disconnected");
      return;
    }
    try {
      const read = await host.call<RunnerTerminalReadResult>(
        "runner",
        "readTerminal",
        { terminalId, cursor },
      );
      if (myGen !== generation) return;
      cursor = read.cursor;
      if (read.data) {
        emulator.writeBase64(read.data);
        syncBuffer();
      }
      if (read.reset) {
        // Server already tore down this viewport; re-open cleanly from fresh snapshot.
        activeTerminalId = undefined;
        rapidResetCount += 1;
        if (rapidResetCount > maxAutoResets) {
          errorText.set(uiText("runnerTerminalStatusError"));
          status.set("error");
          return;
        }
        status.set("resyncing");
        clearTimeout(pollTimer);
        pollTimer = setTimeout(() => {
          pollTimer = undefined;
          void attachViewport(myGen, taskId, sessionId, true);
        }, resyncDelayMs);
        return;
      }
      if (read.closed) {
        activeTerminalId = undefined;
        status.set("closed");
        return;
      }
      rapidResetCount = 0;
      schedulePoll(
        myGen,
        taskId,
        sessionId,
        read.data ? pollActiveMs : pollIdleMs,
      );
    } catch (problem) {
      if (myGen !== generation) return;
      activeTerminalId = undefined;
      if (untracked(host.state).status !== "open") {
        status.set("disconnected");
        return;
      }
      const message =
        problem instanceof Error ? problem.message : String(problem);
      if (/expired/i.test(message) && rapidResetCount < maxAutoResets) {
        rapidResetCount += 1;
        status.set("resyncing");
        clearTimeout(pollTimer);
        pollTimer = setTimeout(() => {
          pollTimer = undefined;
          void attachViewport(myGen, taskId, sessionId, true);
        }, resyncDelayMs);
        return;
      }
      errorText.set(problemText(problem));
      status.set("error");
    }
  }

  effect(() => {
    const taskId = props.taskId;
    const sessionId = props.selectedSessionId;
    const wireStatus = host.state().status;
    reconnectTick();

    if (!sessionId || !host.can("runner.openTerminal")) {
      teardown(true);
      emulator.reset();
      lines.set([]);
      plainText.set("");
      dimensions.set(undefined);
      return;
    }

    if (wireStatus !== "open") {
      teardown(false);
      status.set("disconnected");
      return;
    }

    teardown(true);
    rapidResetCount = 0;
    const myGen = generation;
    untracked(() => {
      void attachViewport(myGen, taskId, sessionId, false);
    });
  });

  function reconnect() {
    rapidResetCount = 0;
    reconnectTick.update((count) => count + 1);
  }

  function handleClose() {
    teardown(true);
    props.onClose();
  }

  const face = () => type("caption");
  const mono = () => monoFontFamily(fonts());

  return (
    <View
      testID="runner-terminal-panel"
      style={{
        borderWidth: 1,
        borderColor: c().strong,
        backgroundColor: c().canvas,
      }}
    >
      <View
        style={{
          ...row,
          flexWrap: "wrap",
          gap: space[8],
          paddingVertical: space[8],
          paddingHorizontal: space[12],
          borderBottomWidth: 1,
          borderColor: c().border,
          backgroundColor: c().surface,
        }}
      >
        <Caption text={uiText("runnerTerminalHeading")} />
        <Badge
          label={uiText("runnerTerminalReadOnlyBadge")}
          tone="neutral"
          variant="outline"
          size="caption"
        />
        <Badge
          label={statusBadgeMeta(status()).label}
          tone={statusBadgeMeta(status()).tone}
          size="caption"
        />
        <If when={dimensions()}>
          {(size) => (
            <Label variant="caption" tone="muted" mono>
              {`${size().cols}×${size().rows}`}
            </Label>
          )}
        </If>
        <View style={{ flex: 1 }} />
        <Button
          label={
            followTail()
              ? uiText("runnerTerminalFollowOn")
              : uiText("runnerTerminalFollowOff")
          }
          tone={followTail() ? "primary" : "plain"}
          size={control.sm}
          labelVariant="caption"
          onPress={() => {
            const next = !followTail();
            followTail.set(next);
            if (next) scrollRef?.scrollToEnd?.({ animated: false });
          }}
        />
        <If when={plainText()}>
          <CopyButton
            value={plainText()}
            label={uiText("runnerTerminalCopyOutput")}
            iconOnly
            tone="plain"
            size={control.sm}
          />
        </If>
        <Button
          label={uiText("runnerTerminalReconnect")}
          icon="refresh"
          iconOnly
          tone="plain"
          size={control.sm}
          disabled={
            status() === "connecting" ||
            status() === "resyncing" ||
            host.state().status !== "open"
          }
          onPress={reconnect}
        />
        <Button
          label={uiText("runnerTerminalHideAction")}
          icon="close"
          iconOnly
          tone="ghost"
          size={control.sm}
          onPress={handleClose}
        />
      </View>

      <If when={props.members.length > 1}>
        <View
          role="tablist"
          accessibilityLabel={uiText("runnerMembersHeading")}
          style={{
            ...row,
            flexWrap: "wrap",
            gap: space[4],
            paddingVertical: space[8],
            paddingHorizontal: space[12],
            borderBottomWidth: 1,
            borderColor: c().border,
            backgroundColor: c().surface,
          }}
        >
          <Each
            of={props.members}
            key={(member) => `${member.slotId}:${member.sessionId}`}
          >
            {(member) => {
              const active = () =>
                member().sessionId === props.selectedSessionId;
              const dotColor = () =>
                member().status === "running"
                  ? c().green
                  : member().status === "crashed"
                    ? c().red
                    : member().status === "stopped"
                      ? c().warning
                      : c().muted;
              return (
                <View
                  role="tab"
                  accessibilityLabel={`@${member().handle}`}
                  accessibilityState={{ selected: active() }}
                  onPress={() => {
                    if (!active()) props.onSelectSession(member().sessionId);
                  }}
                  hoverStyle={{ backgroundColor: c().selected }}
                  focusVisibleStyle={focusRing(c(), "inset")}
                  style={{
                    ...row,
                    gap: space[4],
                    height: control.sm,
                    paddingHorizontal: space[8],
                    borderWidth: 1,
                    borderColor: active() ? c().blue : c().border,
                    backgroundColor: active() ? c().selected : c().canvas,
                    cursor: "pointer",
                  }}
                >
                  <StatusDot color={dotColor()} />
                  <Label
                    variant="caption"
                    mono
                    weight={active() ? weight.strong : weight.regular}
                  >
                    {`@${member().handle}`}
                  </Label>
                </View>
              );
            }}
          </Each>
        </View>
      </If>

      <View
        style={{
          gap: space[4],
          paddingVertical: space[8],
          paddingHorizontal: space[12],
          borderBottomWidth: 1,
          borderColor: c().border,
          backgroundColor: c().surface,
        }}
      >
        <Label variant="caption" tone="mutedInk">
          {uiText("runnerTerminalReadOnlyHint")}
        </Label>
        <If when={props.hideMemberMeta ? undefined : selectedMember()}>
          {(member) => (
            <Label variant="caption" tone="muted" mono lines={2}>
              {[
                `@${member().handle}`,
                `${uiText("runnerMemberSessionLabel")}: ${shortToken(member().sessionId)}`,
                `${uiText("runnerMemberThreadLabel")}: ${member().nativeThreadId ? shortToken(member().nativeThreadId!) : uiText("runnerMemberNoThread")}`,
              ].join(" · ")}
            </Label>
          )}
        </If>
      </View>

      <If when={errorText()}>
        {(message) => (
          <View style={{ padding: space[12], paddingBottom: 0 }}>
            <Callout
              tone="danger"
              icon="warning"
              title={message()}
              actions={
                <Button
                  label={uiText("runnerTerminalReconnect")}
                  icon="refresh"
                  size={control.sm}
                  onPress={reconnect}
                />
              }
            />
          </View>
        )}
      </If>

      <SmoothScroll
        ref={(node: ScrollRef | null) => {
          scrollRef = node ?? undefined;
        }}
        style={{
          height: terminalViewportHeight,
          minHeight: terminalMinHeight,
          backgroundColor: c().canvas,
        }}
      >
        <View
          accessibilityLabel={uiText("runnerTerminalHeading")}
          style={{ padding: space[12] }}
        >
          <If
            when={lines().length > 0}
            else={
              <Label variant="caption" tone="muted" mono>
                {status() === "connecting" || status() === "resyncing"
                  ? uiText("runnerTerminalStatusConnecting")
                  : uiText("runnerTerminalEmptyOutput")}
              </Label>
            }
          >
            <Scroll horizontal>
              <View style={{ gap: 0 }}>
                <Each of={lines()} key={(line) => String(line.index)}>
                  {(line) => (
                    <View
                      style={{
                        ...row,
                        flexWrap: "nowrap",
                        minHeight: face().line,
                        flexShrink: 0,
                      }}
                    >
                      <Each of={line().spans} key="index">
                        {(span) => (
                          <TerminalSpanText
                            span={span()}
                            mono={mono()}
                            fontSize={face().size}
                            lineHeight={face().line}
                          />
                        )}
                      </Each>
                    </View>
                  )}
                </Each>
              </View>
            </Scroll>
          </If>
        </View>
      </SmoothScroll>

      <If when={status() === "closed" || status() === "disconnected"}>
        <View
          style={{
            ...row,
            flexWrap: "wrap",
            gap: space[8],
            paddingVertical: space[8],
            paddingHorizontal: space[12],
            borderTopWidth: 1,
            borderColor: c().border,
            borderLeftWidth: border.thick,
            borderLeftColor:
              status() === "disconnected" ? c().warning : c().muted,
            backgroundColor: c().surface,
          }}
        >
          <Label variant="caption" tone="mutedInk" style={{ flex: 1 }}>
            {status() === "disconnected"
              ? uiText("runnerTerminalDisconnectedHint")
              : uiText("runnerTerminalClosedHint")}
          </Label>
          <If when={status() === "closed" && host.state().status === "open"}>
            <Button
              label={uiText("runnerTerminalReconnect")}
              icon="refresh"
              tone="plain"
              size={control.sm}
              onPress={reconnect}
            />
          </If>
        </View>
      </If>
    </View>
  );
}

function TerminalSpanText(props: {
  span: TerminalSpan;
  mono: string;
  fontSize: number;
  lineHeight: number;
}) {
  const c = colors();
  const palette = () => c();
  const rawFg = () => resolveTerminalColor(props.span.fg, palette());
  const rawBg = () => resolveTerminalColor(props.span.bg, palette());
  const fg = () =>
    props.span.inverse
      ? (rawBg() ?? palette().canvas)
      : (rawFg() ?? palette().ink);
  const bg = () => (props.span.inverse ? (rawFg() ?? palette().ink) : rawBg());

  return (
    <Text
      style={{
        fontFamily: props.mono,
        fontSize: props.fontSize,
        lineHeight: props.lineHeight,
        fontWeight: props.span.bold ? weight.strong : weight.regular,
        fontStyle: props.span.italic ? "italic" : "normal",
        textDecorationLine: props.span.underline ? "underline" : "none",
        opacity: props.span.dim ? opacity.disabled : 1,
        color: fg(),
        ...(bg() ? { backgroundColor: bg() } : {}),
      }}
    >
      {props.span.text}
    </Text>
  );
}
