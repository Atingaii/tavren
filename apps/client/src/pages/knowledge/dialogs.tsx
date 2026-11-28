import type { RoutineSchedule } from "@eta/client-contracts";
import type {
  DreamKind,
  DreamSchedule,
  KnowledgeCandidate,
  KnowledgeRevision,
  KnowledgeSource,
} from "../../services/workbench-types";
import { HOURLY_STEPS } from "@eta/client-contracts";
import { cleanup, effect, signal, View } from "nsh";
import {
  ActionItem,
  ActionMenu,
  Button,
  colors,
  dialogWidth,
  Field,
  focusRing,
  Label,
  Markdown,
  Modal,
  row,
  SmoothScroll,
  textFaces,
  textStyle,
} from "../../components";
import { CheckControl } from "../../components/check-control";
import { showToast } from "../../components/toast";
import { ToggleSwitch } from "../../components/toggle-switch";
import { control, icon, space, weight } from "../../components/tokens";
import { formatLocale, uiText } from "../../i18n";
import { useHost } from "../../services/host";
import { problemText } from "../../services/problem-text";
import { Badge, Callout, CopyButton, FormField, TimeField } from "../../ui";
import { timeZones, upcomingTimes, weekday } from "../routines/schedule";

const modalBodyMaxHeight = 520;
const multilineHeight = 144;
const metaLabelWidth = 104;
const timeInputWidth = 120;
const cronInputWidth = 180;
const knowledgeSlugPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u;
const knowledgeSlugMaxLength = 100;

function isValidKnowledgeSlug(value: string): boolean {
  const trimmed = value.trim();
  return (
    trimmed.length > 0 &&
    trimmed.length <= knowledgeSlugMaxLength &&
    knowledgeSlugPattern.test(trimmed)
  );
}

export function formatKnowledgeDate(at: number): string {
  return new Date(at).toLocaleString(formatLocale(), {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function dreamKindLabel(kind: DreamKind): string {
  return uiText(
    kind === "daily" ? "knowledgeScheduleDaily" : "knowledgeScheduleDeep",
  );
}

export function SourceDetailModal(props: {
  projectId: string;
  sourceId: string;
  initial?: KnowledgeSource;
  phone: boolean;
  onClose: () => void;
}) {
  const host = useHost();
  const c = colors();
  const source = signal<KnowledgeSource | null | undefined>(props.initial);
  const loading = signal(!props.initial);
  const loadError = signal("");

  effect(() => {
    if (props.initial) {
      source.set(props.initial);
      loading.set(false);
      return;
    }
    let alive = true;
    loading.set(true);
    loadError.set("");
    void host
      .call<{ source: KnowledgeSource | null }>("knowledge", "source", {
        projectId: props.projectId,
        sourceId: props.sourceId,
      })
      .then(
        (result) => {
          if (!alive) return;
          source.set(result.source);
          loading.set(false);
        },
        (problem: unknown) => {
          if (!alive) return;
          loadError.set(problemText(problem));
          loading.set(false);
        },
      );
    cleanup(() => {
      alive = false;
    });
  });

  return (
    <Modal
      title={source()?.title ?? uiText("knowledgeSourceDetailTitle")}
      width={dialogWidth.lg}
      phone={props.phone}
      sheet={props.phone}
      onClose={props.onClose}
    >
      <SmoothScroll style={{ maxHeight: modalBodyMaxHeight }}>
        <View style={{ padding: space[16], gap: space[12] }}>
          <If when={loading()}>
            <Label variant="small" tone="muted">
              {uiText("loadingEllipsis")}
            </Label>
          </If>
          <If when={loadError()}>
            {(message) => (
              <Callout tone="danger" icon="warning" title={message()} />
            )}
          </If>
          <If when={!loading() && !loadError() && source() === null}>
            <Callout
              tone="warning"
              icon="info"
              title={uiText("knowledgeSourceNotFound")}
            />
          </If>
          <If when={source()}>
            {(item) => (
              <>
                <View
                  style={{
                    padding: space[12],
                    gap: space[8],
                    borderWidth: 1,
                    borderColor: c().border,
                    backgroundColor: c().surface,
                  }}
                >
                  <MetaRow
                    label={uiText("knowledgeSourceOriginLabel")}
                    value={item().origin}
                    mono
                  />
                  <MetaRow
                    label={uiText("knowledgeSourceVersionLabel")}
                    value={item().sourceVersion}
                    mono
                  />
                  <MetaRow
                    label={uiText("knowledgeSourceEventSeqLabel")}
                    value={`#${item().eventSequence}`}
                    mono
                  />
                  <View style={{ ...row, gap: space[8] }}>
                    <Label
                      variant="caption"
                      tone="muted"
                      style={{ width: metaLabelWidth, flexShrink: 0 }}
                    >
                      {uiText("knowledgeSourceShaLabel")}
                    </Label>
                    <Label
                      variant="caption"
                      mono
                      lines={1}
                      style={{ flex: 1, minWidth: 0 }}
                    >
                      {item().sha256}
                    </Label>
                    <CopyButton
                      value={item().sha256}
                      label={uiText("copy")}
                      iconOnly
                      tone="ghost"
                      size={control.sm}
                    />
                  </View>
                  <MetaRow
                    label={uiText("knowledgeSourceCreatedLabel")}
                    value={formatKnowledgeDate(item().createdAt)}
                  />
                </View>
                <View
                  style={{
                    padding: space[12],
                    borderWidth: 1,
                    borderColor: c().border,
                    backgroundColor: c().canvas,
                  }}
                >
                  <Markdown value={item().body} />
                </View>
              </>
            )}
          </If>
        </View>
      </SmoothScroll>
      <View
        style={{
          ...row,
          justifyContent: "flex-end",
          padding: space[12],
          borderTopWidth: 1,
          borderColor: c().border,
          backgroundColor: c().surface,
        }}
      >
        <Button label={uiText("close")} onPress={props.onClose} />
      </View>
    </Modal>
  );
}

export function AddSourceModal(props: {
  projectId: string;
  phone: boolean;
  onAdded: (source: KnowledgeSource) => void;
  onClose: () => void;
}) {
  const host = useHost();
  const c = colors();
  const type = textFaces();
  const title = signal("");
  const origin = signal("");
  const sourceVersion = signal("v1");
  const body = signal("");
  const busy = signal(false);
  const submitError = signal("");

  const canSave = () =>
    Boolean(
      title().trim() &&
        origin().trim() &&
        sourceVersion().trim() &&
        body().trim() &&
        !busy(),
    );

  async function submit() {
    if (!canSave()) return;
    busy.set(true);
    submitError.set("");
    try {
      const result = await host.call<{ source: KnowledgeSource }>(
        "knowledge",
        "addSource",
        {
          projectId: props.projectId,
          title: title().trim(),
          origin: origin().trim(),
          sourceVersion: sourceVersion().trim(),
          body: body().trim(),
        },
      );
      showToast({ title: uiText("knowledgeSourceAddedToast") });
      props.onAdded(result.source);
    } catch (problem) {
      submitError.set(problemText(problem));
    } finally {
      busy.set(false);
    }
  }

  return (
    <Modal
      title={uiText("knowledgeAddSourceTitle")}
      width={dialogWidth.lg}
      phone={props.phone}
      sheet={props.phone}
      onClose={props.onClose}
    >
      <SmoothScroll style={{ maxHeight: modalBodyMaxHeight }}>
        <View style={{ padding: space[16], gap: space[12] }}>
          <If when={submitError()}>
            {(message) => (
              <Callout tone="danger" icon="warning" title={message()} />
            )}
          </If>
          <FormField label={uiText("knowledgeEntryTitleLabel")}>
            <Field
              label={uiText("knowledgeEntryTitleLabel")}
              value={title()}
              onChange={title.set}
            />
          </FormField>
          <View style={{ ...row, gap: space[8] }}>
            <View style={{ flex: 1 }}>
              <FormField label={uiText("knowledgeSourceOriginLabel")}>
                <Field
                  label={uiText("knowledgeSourceOriginLabel")}
                  placeholder={uiText("knowledgeSourceOriginPlaceholder")}
                  value={origin()}
                  onChange={origin.set}
                />
              </FormField>
            </View>
            <View style={{ flex: 1 }}>
              <FormField label={uiText("knowledgeSourceVersionLabel")}>
                <Field
                  label={uiText("knowledgeSourceVersionLabel")}
                  placeholder={uiText("knowledgeSourceVersionPlaceholder")}
                  value={sourceVersion()}
                  onChange={sourceVersion.set}
                />
              </FormField>
            </View>
          </View>
          <FormField label={uiText("knowledgeSourceBodyLabel")}>
            <Field
              label={uiText("knowledgeSourceBodyLabel")}
              value={body()}
              onChange={body.set}
              multiline
              style={{
                height: multilineHeight,
                paddingVertical: space[8],
                ...textStyle(type("small"), "prose"),
              }}
            />
          </FormField>
        </View>
      </SmoothScroll>
      <View
        style={{
          ...row,
          justifyContent: "flex-end",
          gap: space[8],
          padding: space[12],
          borderTopWidth: 1,
          borderColor: c().border,
          backgroundColor: c().surface,
        }}
      >
        <Button label={uiText("cancel")} onPress={props.onClose} />
        <Button
          label={uiText("save")}
          tone="primary"
          busy={busy()}
          disabled={!canSave()}
          onPress={() => void submit()}
        />
      </View>
    </Modal>
  );
}

export function ProposeCandidateModal(props: {
  projectId: string;
  sources: readonly KnowledgeSource[];
  initial?: KnowledgeRevision;
  phone: boolean;
  onCreated: (candidate: KnowledgeCandidate) => void;
  onClose: () => void;
}) {
  const host = useHost();
  const c = colors();
  const type = textFaces();
  const slug = signal(props.initial?.slug ?? "");
  const title = signal(props.initial?.title ?? "");
  const body = signal(props.initial?.body ?? "");
  const rationale = signal("");
  const selectedSourceIds = signal<string[]>(props.initial?.sourceIds ?? []);
  const busy = signal(false);
  const submitError = signal("");

  const slugInvalid = () =>
    Boolean(slug().trim()) && !isValidKnowledgeSlug(slug());

  const canSave = () =>
    Boolean(
      isValidKnowledgeSlug(slug()) &&
        title().trim() &&
        body().trim() &&
        rationale().trim() &&
        !busy(),
    );

  function toggleSource(id: string, checked: boolean) {
    selectedSourceIds.update((prev) =>
      checked
        ? prev.includes(id)
          ? prev
          : [...prev, id]
        : prev.filter((item) => item !== id),
    );
  }

  async function submit() {
    if (!canSave()) return;
    busy.set(true);
    submitError.set("");
    try {
      const result = await host.call<{ candidate: KnowledgeCandidate }>(
        "knowledge",
        "propose",
        {
          projectId: props.projectId,
          slug: slug().trim(),
          title: title().trim(),
          body: body().trim(),
          rationale: rationale().trim(),
          ...(selectedSourceIds().length
            ? { sourceIds: selectedSourceIds() }
            : {}),
        },
      );
      showToast({
        title: uiText("knowledgeProposedToast", {
          slug: result.candidate.slug,
        }),
      });
      props.onCreated(result.candidate);
    } catch (problem) {
      submitError.set(problemText(problem));
    } finally {
      busy.set(false);
    }
  }

  return (
    <Modal
      title={uiText("knowledgeProposeTitle")}
      width={dialogWidth.lg}
      phone={props.phone}
      sheet={props.phone}
      onClose={props.onClose}
    >
      <SmoothScroll style={{ maxHeight: modalBodyMaxHeight }}>
        <View style={{ padding: space[16], gap: space[12] }}>
          <If when={submitError()}>
            {(message) => (
              <Callout tone="danger" icon="warning" title={message()} />
            )}
          </If>
          <FormField
            label={uiText("knowledgeSlugLabel")}
            hint={uiText("knowledgeSlugHint")}
            error={slugInvalid() ? uiText("knowledgeSlugInvalid") : undefined}
          >
            <Field
              label={uiText("knowledgeSlugLabel")}
              placeholder={uiText("knowledgeSlugPlaceholder")}
              value={slug()}
              invalid={slugInvalid()}
              onChange={slug.set}
            />
          </FormField>
          <FormField label={uiText("knowledgeEntryTitleLabel")}>
            <Field
              label={uiText("knowledgeEntryTitleLabel")}
              placeholder={uiText("knowledgeEntryTitlePlaceholder")}
              value={title()}
              onChange={title.set}
            />
          </FormField>
          <FormField label={uiText("knowledgeRationaleLabel")}>
            <Field
              label={uiText("knowledgeRationaleLabel")}
              placeholder={uiText("knowledgeRationalePlaceholder")}
              value={rationale()}
              onChange={rationale.set}
            />
          </FormField>
          <FormField label={uiText("knowledgeBodyLabel")}>
            <Field
              label={uiText("knowledgeBodyLabel")}
              placeholder={uiText("knowledgeBodyPlaceholder")}
              value={body()}
              onChange={body.set}
              multiline
              style={{
                height: multilineHeight,
                paddingVertical: space[8],
                ...textStyle(type("small"), "prose"),
              }}
            />
          </FormField>
          <If when={props.sources.length > 0}>
            <View style={{ gap: space[8] }}>
              <Label variant="small" weight={weight.strong}>
                {uiText("knowledgeCitedSources")}
              </Label>
              <Each of={props.sources} key={(item) => item.id}>
                {(item) => (
                  <CheckControl
                    label={item().title}
                    checked={selectedSourceIds().includes(item().id)}
                    size={icon.sm}
                    style={{
                      ...row,
                      gap: space[8],
                      paddingVertical: space[4],
                    }}
                    onChange={(checked) => toggleSource(item().id, checked)}
                  >
                    <Label variant="caption" lines={1} style={{ flex: 1 }}>
                      {`${item().title} (${item().origin} · ${item().sourceVersion})`}
                    </Label>
                  </CheckControl>
                )}
              </Each>
            </View>
          </If>
        </View>
      </SmoothScroll>
      <View
        style={{
          ...row,
          justifyContent: "flex-end",
          gap: space[8],
          padding: space[12],
          borderTopWidth: 1,
          borderColor: c().border,
          backgroundColor: c().surface,
        }}
      >
        <Button label={uiText("cancel")} onPress={props.onClose} />
        <Button
          label={uiText("knowledgeProposeEntry")}
          tone="primary"
          busy={busy()}
          disabled={!canSave()}
          onPress={() => void submit()}
        />
      </View>
    </Modal>
  );
}

export function DreamScheduleModal(props: {
  projectId: string;
  schedule: DreamSchedule;
  phone: boolean;
  onSaved: (schedule: DreamSchedule) => void;
  onClose: () => void;
}) {
  const host = useHost();
  const c = colors();
  const existing = props.schedule.schedule;
  const enabled = signal(props.schedule.enabled);
  const kind = signal<RoutineSchedule["kind"]>(existing.kind);
  const at = signal(
    existing.kind === "daily" || existing.kind === "weekly"
      ? existing.time
      : "03:00",
  );
  const days = signal<number[]>(
    existing.kind === "weekly" ? existing.days : [0],
  );
  const every = signal<(typeof HOURLY_STEPS)[number]>(
    existing.kind === "hourly" ? existing.every : 6,
  );
  const cron = signal(existing.kind === "cron" ? existing.cron : "0 3 * * *");
  const timezone = signal(
    props.schedule.timezone ||
      new Intl.DateTimeFormat().resolvedOptions().timeZone ||
      "UTC",
  );
  const busy = signal(false);
  const submitError = signal("");

  const kinds = {
    daily: "dailySchedule",
    weekly: "weeklySchedule",
    hourly: "hourlySchedule",
    cron: "cronSchedule",
  } as const;

  function buildSchedule(): RoutineSchedule | undefined {
    switch (kind()) {
      case "daily":
      case "weekly": {
        if (!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(at().trim())) return undefined;
        if (kind() === "daily") return { kind: "daily", time: at().trim() };
        if (days().length) {
          return {
            kind: "weekly",
            time: at().trim(),
            days: [...days()].sort(),
          };
        }
        return undefined;
      }
      case "hourly":
        return { kind: "hourly", every: every() };
      case "cron":
        return cron().trim().split(/\s+/).length === 5
          ? { kind: "cron", cron: cron().trim() }
          : undefined;
    }
  }

  const preview = () => {
    const next = buildSchedule();
    return next ? upcomingTimes(next, timezone()) : "";
  };

  const canSave = () =>
    Boolean(buildSchedule() && timezone().trim() && !busy());

  const intervalLabel = (hours: number) =>
    hours === 1 ? uiText("intervalHour") : uiText("intervalHours", { hours });

  async function submit() {
    const next = buildSchedule();
    if (!next || !canSave()) return;
    busy.set(true);
    submitError.set("");
    try {
      const result = await host.call<{ schedule: DreamSchedule }>(
        "knowledge",
        "configure",
        {
          projectId: props.projectId,
          kind: props.schedule.kind,
          schedule: next,
          timezone: timezone().trim(),
          enabled: enabled(),
        },
      );
      showToast({
        title: uiText("knowledgeScheduleSavedToast", {
          kind: dreamKindLabel(props.schedule.kind),
        }),
      });
      props.onSaved(result.schedule);
    } catch (problem) {
      submitError.set(problemText(problem));
    } finally {
      busy.set(false);
    }
  }

  return (
    <Modal
      title={uiText("knowledgeConfigureTitle", {
        kind: dreamKindLabel(props.schedule.kind),
      })}
      width={dialogWidth.md}
      phone={props.phone}
      sheet={props.phone}
      onClose={props.onClose}
    >
      <SmoothScroll style={{ maxHeight: modalBodyMaxHeight }}>
        <View style={{ padding: space[16], gap: space[12] }}>
          <If when={submitError()}>
            {(message) => (
              <Callout tone="danger" icon="warning" title={message()} />
            )}
          </If>
          <View
            style={{
              ...row,
              justifyContent: "space-between",
              padding: space[12],
              borderWidth: 1,
              borderColor: c().border,
              backgroundColor: c().surface,
            }}
          >
            <View style={{ gap: space[2], flex: 1 }}>
              <Label weight={weight.strong}>
                {dreamKindLabel(props.schedule.kind)}
              </Label>
              <Label variant="caption" tone="muted">
                {enabled()
                  ? uiText("knowledgeScheduleEnabled")
                  : uiText("knowledgeScheduleDisabled")}
              </Label>
            </View>
            <ToggleSwitch
              label={dreamKindLabel(props.schedule.kind)}
              checked={enabled()}
              onChange={enabled.set}
            />
          </View>

          <FormField label={uiText("schedule")}>
            <View style={{ ...row, gap: space[8], flexWrap: "wrap" }}>
              <ActionMenu
                label={uiText("scheduleFrequency")}
                value={uiText(kinds[kind()])}
                triggerStyle={{ height: control.md }}
              >
                {(Object.keys(kinds) as RoutineSchedule["kind"][]).map(
                  (option) => (
                    <ActionItem
                      label={uiText(kinds[option])}
                      checked={kind() === option}
                      onSelect={() => kind.set(option)}
                    />
                  ),
                )}
              </ActionMenu>

              <If when={kind() === "daily" || kind() === "weekly"}>
                <TimeField
                  label={uiText("time")}
                  value={at()}
                  hourCycle={formatLocale() === "zh-CN" ? "h23" : "h12"}
                  height={control.md}
                  paddingHorizontal={space[8]}
                  iconSize={icon.sm}
                  style={{ width: timeInputWidth }}
                  onChange={at.set}
                />
              </If>

              <If when={kind() === "hourly"}>
                <ActionMenu
                  label={uiText("repeatEvery")}
                  value={intervalLabel(every())}
                  triggerStyle={{ height: control.md }}
                >
                  <Each of={[...HOURLY_STEPS]}>
                    {(hours) => (
                      <ActionItem
                        label={intervalLabel(hours())}
                        checked={every() === hours()}
                        onSelect={() => every.set(hours())}
                      />
                    )}
                  </Each>
                </ActionMenu>
              </If>

              <If when={kind() === "cron"}>
                <Field
                  label={uiText("cronExpression")}
                  placeholder="0 3 * * *"
                  value={cron()}
                  onChange={cron.set}
                  compact
                  style={{ width: cronInputWidth }}
                />
              </If>
            </View>

            <If when={kind() === "weekly"}>
              <View
                style={{
                  ...row,
                  marginTop: space[8],
                  height: control.md,
                  borderWidth: 1,
                  borderColor: c().border,
                  alignSelf: "flex-start",
                }}
              >
                <Each of={[1, 2, 3, 4, 5, 6, 0]}>
                  {(day) => (
                    <View
                      role="button"
                      accessibilityLabel={weekday(day())}
                      accessibilityState={{ selected: days().includes(day()) }}
                      onPress={() =>
                        days.update((prev) =>
                          prev.includes(day())
                            ? prev.filter((item) => item !== day())
                            : [...prev, day()],
                        )
                      }
                      focusVisibleStyle={focusRing(c(), "inset")}
                      style={{
                        width: control.md,
                        alignSelf: "stretch",
                        alignItems: "center",
                        justifyContent: "center",
                        cursor: "pointer",
                        backgroundColor: days().includes(day())
                          ? c().button
                          : "transparent",
                      }}
                    >
                      <Label
                        variant="caption"
                        tone={days().includes(day()) ? "buttonInk" : "muted"}
                      >
                        {weekday(day())}
                      </Label>
                    </View>
                  )}
                </Each>
              </View>
            </If>

            <If when={preview()}>
              <Label
                variant="caption"
                tone="muted"
                style={{ marginTop: space[4] }}
              >
                {preview()}
              </Label>
            </If>
          </FormField>

          <FormField label={uiText("timeZone")}>
            <ActionMenu
              label={uiText("timeZone")}
              value={timezone()}
              truncateValue
              triggerStyle={{ width: "100%", height: control.md }}
            >
              <Each of={timeZones(timezone())}>
                {(zone) => (
                  <ActionItem
                    label={zone()}
                    checked={timezone() === zone()}
                    onSelect={() => timezone.set(zone())}
                  />
                )}
              </Each>
            </ActionMenu>
          </FormField>
        </View>
      </SmoothScroll>
      <View
        style={{
          ...row,
          justifyContent: "flex-end",
          gap: space[8],
          padding: space[12],
          borderTopWidth: 1,
          borderColor: c().border,
          backgroundColor: c().surface,
        }}
      >
        <Button label={uiText("cancel")} onPress={props.onClose} />
        <Button
          label={uiText("save")}
          tone="primary"
          busy={busy()}
          disabled={!canSave()}
          onPress={() => void submit()}
        />
      </View>
    </Modal>
  );
}

export function RollbackConfirmModal(props: {
  projectId: string;
  slug: string;
  currentVersion: number;
  targetVersion: number;
  phone: boolean;
  onRolledBack: (entry: KnowledgeRevision) => void;
  onClose: () => void;
}) {
  const host = useHost();
  const c = colors();
  const busy = signal(false);
  const submitError = signal("");

  async function confirm() {
    if (busy()) return;
    busy.set(true);
    submitError.set("");
    try {
      const result = await host.call<{ entry: KnowledgeRevision }>(
        "knowledge",
        "rollback",
        {
          projectId: props.projectId,
          slug: props.slug,
          version: props.targetVersion,
          expectedVersion: props.currentVersion,
        },
      );
      showToast({
        title: uiText("knowledgeRolledBackToast", {
          version: props.targetVersion,
          next: result.entry.version,
        }),
      });
      props.onRolledBack(result.entry);
    } catch (problem) {
      submitError.set(problemText(problem));
    } finally {
      busy.set(false);
    }
  }

  return (
    <Modal
      title={uiText("knowledgeRollbackConfirmTitle")}
      width={dialogWidth.sm}
      phone={props.phone}
      sheet={props.phone}
      onClose={props.onClose}
    >
      <View style={{ padding: space[16], gap: space[12] }}>
        <If when={submitError()}>
          {(message) => (
            <Callout tone="danger" icon="warning" title={message()} />
          )}
        </If>
        <Label variant="small">
          {uiText("knowledgeRollbackConfirmBody", {
            slug: props.slug,
            target: props.targetVersion,
            current: props.currentVersion,
          })}
        </Label>
        <View style={{ ...row, gap: space[8] }}>
          <Badge label={props.slug} variant="outline" size="caption" />
          <Badge
            label={`v${props.currentVersion} → v${props.targetVersion}`}
            tone="warning"
            size="caption"
          />
        </View>
      </View>
      <View
        style={{
          ...row,
          justifyContent: "flex-end",
          gap: space[8],
          padding: space[12],
          borderTopWidth: 1,
          borderColor: c().border,
          backgroundColor: c().surface,
        }}
      >
        <Button label={uiText("cancel")} onPress={props.onClose} />
        <Button
          label={uiText("knowledgeRollbackAction", {
            version: props.targetVersion,
          })}
          tone="primary"
          busy={busy()}
          onPress={() => void confirm()}
        />
      </View>
    </Modal>
  );
}

function MetaRow(props: { label: string; value: string; mono?: boolean }) {
  return (
    <View style={{ ...row, alignItems: "flex-start", gap: space[8] }}>
      <Label
        variant="caption"
        tone="muted"
        style={{ width: metaLabelWidth, flexShrink: 0 }}
      >
        {props.label}
      </Label>
      <Label
        variant="caption"
        mono={props.mono}
        style={{ flex: 1, minWidth: 0 }}
      >
        {props.value}
      </Label>
    </View>
  );
}
