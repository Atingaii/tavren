import type {
  RequirementDetail,
  RequirementDocumentVersion,
  RequirementEditableStatus,
  RequirementEvidence,
  RequirementResults,
} from "@eta/client-contracts";
import type { JSX } from "nsh";
import type { Layout } from "../../components";
import { cleanup, effect, signal, untracked, View } from "nsh";
import {
  ActionItem,
  ActionMenu,
  Button,
  Caption,
  colors,
  DetailSkeleton,
  dialogWidth,
  focusRing,
  grow,
  Header,
  Icon,
  Label,
  Markdown,
  Modal,
  row,
  SmoothScroll,
} from "../../components";
import { EmptyState } from "../../components/empty-state";
import { StatusDot } from "../../components/status-dot";
import { showToast } from "../../components/toast";
import { border, control, icon, space, weight } from "../../components/tokens";
import { formatLocale, uiText } from "../../i18n";
import { relativeTime, useHost } from "../../services/host";
import { problemText } from "../../services/problem-text";
import { Badge, Callout, Tabs } from "../../ui";
import {
  AcceptDeliveryModal,
  AddRepositoryModal,
  AttachDocumentModal,
  DocumentViewerModal,
  EvidenceDetailModal,
  LinkTaskModal,
  RecordEvidenceModal,
  ReviseRequirementModal,
  SetCandidateModal,
} from "./dialogs";
import {
  activeCandidatesByRepo,
  allowedStatusTransitions,
  canAcceptRequirement,
  criterionStateLabel,
  criterionStateMeta,
  documentKindLabelKey,
  evidenceFreshness,
  evidenceKindLabelKey,
  evidenceStaleReason,
  formatRequirementDate,
  isDetailWritable,
  isEvidenceStale,
  requirementStatusLabel,
  requirementStatusMeta,
  shortSha,
} from "./helpers";

const inspectorWidth = 360;
const specMaxWidth = 840;

export function RequirementDetailPane(props: {
  requirementId: string;
  revision?: number;
  layout: Layout;
  onRevisionChange: (revision?: number) => void;
  onOpenTask: (taskId: string) => void;
  onBack?: () => void;
}) {
  const host = useHost();
  const c = colors();
  const phone = () => props.layout === "phone";
  const desktop = () => props.layout === "desktop";

  const detail = signal<RequirementDetail | undefined>(undefined);
  const loading = signal(true);
  const loadError = signal("");
  const notFound = signal(false);
  const refreshTick = signal(0);
  const statusBusy = signal(false);

  const inspectorOpen = signal(true);
  const drawerOpen = signal(false);
  const phoneTab = signal<"spec" | "traceability">("spec");

  const revising = signal(false);
  const accepting = signal(false);
  const viewingEvidence = signal<RequirementEvidence | undefined>(undefined);
  const viewingDocument = signal<RequirementDocumentVersion | undefined>(
    undefined,
  );
  const attachingDocument = signal(false);
  const linkingTask = signal<{ criterionId?: string } | undefined>(undefined);
  const addingRepo = signal(false);
  const settingCandidate = signal(false);
  const recordingEvidence = signal(false);

  const liveSummary = () =>
    host.requirements().find((item) => item.id === props.requirementId);
  const liveSignature = () => {
    const summary = liveSummary();
    return summary
      ? `${summary.updatedAt}:${summary.currentRevision}:${summary.status}:${summary.acceptance.met}/${summary.acceptance.total}`
      : "";
  };

  function reload() {
    refreshTick.update((count) => count + 1);
  }

  effect(() => {
    const id = props.requirementId;
    const rev = props.revision;
    liveSignature();
    refreshTick();
    if (!id) {
      detail.set(undefined);
      loading.set(false);
      loadError.set("");
      notFound.set(false);
      return;
    }
    let alive = true;
    const initialLoad = untracked(detail)?.id !== id;
    if (initialLoad) {
      detail.set(undefined);
      loading.set(true);
    }
    loadError.set("");
    notFound.set(false);
    void host
      .call<RequirementResults["get"]>("requirements", "get", {
        requirementId: id,
        ...(rev ? { revision: rev } : {}),
      })
      .then(
        (result) => {
          if (!alive) return;
          detail.set(result);
          loading.set(false);
        },
        (problem: unknown) => {
          if (!alive) return;
          const raw =
            problem instanceof Error ? problem.message : String(problem);
          if (/no such requirement/i.test(raw)) {
            notFound.set(true);
            detail.set(undefined);
          } else {
            loadError.set(problemText(problem));
          }
          loading.set(false);
        },
      );
    cleanup(() => {
      alive = false;
    });
  });

  const projectName = (projectId: string) =>
    host.projects().find((project) => project.id === projectId)?.name ??
    projectId;

  async function changeStatus(next: RequirementEditableStatus) {
    const item = detail();
    if (!item || statusBusy()) return;
    statusBusy.set(true);
    try {
      const updated = await host.call<RequirementResults["setStatus"]>(
        "requirements",
        "setStatus",
        {
          requirementId: item.id,
          expectedRevision: item.currentRevision,
          status: next,
        },
      );
      detail.set(updated);
      showToast({ title: uiText("requirementStatusChangedToast") });
    } catch (problem) {
      showToast({
        title: uiText("saveFailed"),
        body: problemText(problem),
        tone: "red",
      });
    } finally {
      statusBusy.set(false);
    }
  }

  function InspectorBody(bodyProps: { item: RequirementDetail }) {
    const item = () => bodyProps.item;
    const writable = () => isDetailWritable(item());
    const activeByRepo = () => activeCandidatesByRepo(item().candidates);
    const staleCount = () =>
      item().evidence.filter((entry) =>
        isEvidenceStale(evidenceFreshness(entry, item())),
      ).length;

    const repoName = (repositoryId: string) =>
      item().repositories.find((repo) => repo.id === repositoryId)?.name ??
      projectName(repositoryId);

    const criterionTitle = (acceptanceId: string) =>
      item().items.find((entry) => entry.id === acceptanceId)?.title ??
      acceptanceId;

    return (
      <SmoothScroll style={grow} scrollbar={false}>
        <InspectorSection
          label={uiText("requirementEvidence")}
          count={item().evidence.length}
          accent={staleCount() > 0 ? "warning" : undefined}
          action={
            writable() && host.can("requirements.recordEvidence") ? (
              <Button
                label={uiText("requirementRecordEvidence")}
                icon="plus"
                tone="ghost"
                size={control.sm}
                labelVariant="caption"
                onPress={() => recordingEvidence.set(true)}
              />
            ) : undefined
          }
        >
          <If
            when={item().evidence.length > 0}
            else={<InspectorEmpty text={uiText("requirementNoEvidence")} />}
          >
            <Each of={item().evidence} key={(entry) => entry.id}>
              {(entry) => {
                const freshness = () => evidenceFreshness(entry(), item());
                const stale = () => isEvidenceStale(freshness());
                return (
                  <View
                    role="button"
                    accessibilityLabel={`${entry().checkId} · ${entry().summary}`}
                    onPress={() => viewingEvidence.set(entry())}
                    hoverStyle={{ backgroundColor: c().selected }}
                    focusVisibleStyle={focusRing(c(), "inset")}
                    style={{
                      gap: space[4],
                      paddingVertical: space[8],
                      paddingHorizontal: space[12],
                      borderLeftWidth: stale() ? border.thick : 0,
                      borderLeftColor: stale() ? c().warning : "transparent",
                      borderBottomWidth: 1,
                      borderBottomColor: c().border,
                      backgroundColor: c().canvas,
                      cursor: "pointer",
                    }}
                  >
                    <View style={{ ...row, gap: space[8] }}>
                      <Badge
                        label={
                          entry().revoked
                            ? uiText("requirementEvidenceRevoked")
                            : entry().verdict === "passed"
                              ? uiText("requirementEvidencePassed")
                              : uiText("requirementEvidenceFailed")
                        }
                        tone={
                          entry().revoked
                            ? "neutral"
                            : entry().verdict === "passed"
                              ? "green"
                              : "red"
                        }
                        size="caption"
                      />
                      <Label
                        variant="caption"
                        mono
                        weight={weight.strong}
                        lines={1}
                        style={{ flex: 1 }}
                      >
                        {entry().checkId}
                      </Label>
                      <Label variant="caption" tone="muted" mono>
                        {shortSha(entry().commitSha)}
                      </Label>
                    </View>
                    <Label variant="caption" tone="mutedInk" lines={1}>
                      {criterionTitle(entry().acceptanceId)}
                    </Label>
                    <View style={{ ...row, flexWrap: "wrap", gap: space[4] }}>
                      <Badge
                        label={
                          entry().runKind === "runner_delivery"
                            ? uiText("runnerKindDelivery")
                            : uiText("runnerKindCodex")
                        }
                        tone={
                          entry().runKind === "runner_delivery"
                            ? "blue"
                            : "neutral"
                        }
                        variant="outline"
                        size="caption"
                      />
                      <Label variant="caption" tone="muted">
                        {[
                          uiText("requirementRevisionTag", {
                            version: entry().revision,
                          }),
                          uiText(evidenceKindLabelKey[entry().kind]),
                          repoName(entry().repositoryId),
                        ].join(" · ")}
                      </Label>
                      <If when={stale()}>
                        <Badge
                          label={uiText("requirementEvidenceStale")}
                          tone="warning"
                          size="caption"
                        />
                      </If>
                      <If when={entry().carriedFrom}>
                        <Badge
                          label={uiText("requirementEvidenceCarried")}
                          tone="blue"
                          variant="outline"
                          size="caption"
                        />
                      </If>
                    </View>
                    <If when={stale()}>
                      <Label variant="caption" tone="warningInk" lines={2}>
                        {evidenceStaleReason(freshness())}
                      </Label>
                    </If>
                  </View>
                );
              }}
            </Each>
          </If>
        </InspectorSection>

        <InspectorSection
          label={uiText("requirementLinkedTasks")}
          count={item().tasks.length}
          action={
            writable() && host.can("requirements.linkTask") ? (
              <Button
                label={uiText("requirementLinkTask")}
                icon="plus"
                tone="ghost"
                size={control.sm}
                labelVariant="caption"
                onPress={() => linkingTask.set({})}
              />
            ) : undefined
          }
        >
          <If
            when={item().tasks.length > 0}
            else={<InspectorEmpty text={uiText("requirementNoLinkedTasks")} />}
          >
            <Each of={item().tasks} key={(entry) => entry.taskId}>
              {(entry) => {
                const boardTask = () =>
                  host.tasks().find((t) => t.id === entry().taskId);
                return (
                  <View
                    role="button"
                    accessibilityLabel={`#${entry().taskNumber} ${entry().title}`}
                    onPress={() => props.onOpenTask(entry().taskId)}
                    hoverStyle={{ backgroundColor: c().selected }}
                    focusVisibleStyle={focusRing(c(), "inset")}
                    style={{
                      ...row,
                      gap: space[8],
                      paddingVertical: space[8],
                      paddingHorizontal: space[12],
                      borderBottomWidth: 1,
                      borderColor: c().border,
                      backgroundColor: c().canvas,
                      cursor: "pointer",
                    }}
                  >
                    <Label variant="caption" tone="muted" mono>
                      {`#${entry().taskNumber}`}
                    </Label>
                    <View style={{ flex: 1, minWidth: 0, gap: space[2] }}>
                      <Label variant="small" lines={1}>
                        {boardTask()?.title ?? entry().title}
                      </Label>
                      <Label variant="caption" tone="muted" lines={1}>
                        {[repoName(entry().repositoryId), boardTask()?.status]
                          .filter(Boolean)
                          .join(" · ")}
                      </Label>
                    </View>
                    <Icon name="right" size={icon.sm} tone="muted" />
                  </View>
                );
              }}
            </Each>
          </If>
        </InspectorSection>

        <InspectorSection
          label={uiText("requirementCandidates")}
          count={activeByRepo().size}
          action={
            <View style={{ ...row, gap: space[4] }}>
              <If when={host.can("requirements.addRepository")}>
                <Button
                  label={uiText("requirementAddRepository")}
                  icon="folder"
                  tone="ghost"
                  size={control.sm}
                  labelVariant="caption"
                  onPress={() => addingRepo.set(true)}
                />
              </If>
              <If when={writable() && host.can("requirements.setCandidate")}>
                <Button
                  label={uiText("requirementSetCandidate")}
                  icon="plus"
                  tone="ghost"
                  size={control.sm}
                  labelVariant="caption"
                  onPress={() => settingCandidate.set(true)}
                />
              </If>
            </View>
          }
        >
          <Each of={item().repositories} key={(repo) => repo.id}>
            {(repo) => {
              const current = () => activeByRepo().get(repo().id);
              const priorCount = () =>
                Math.max(
                  0,
                  item().candidates.filter(
                    (entry) => entry.repositoryId === repo().id,
                  ).length - 1,
                );
              return (
                <View
                  style={{
                    gap: space[4],
                    paddingVertical: space[8],
                    paddingHorizontal: space[12],
                    borderBottomWidth: 1,
                    borderColor: c().border,
                    backgroundColor: c().canvas,
                  }}
                >
                  <View style={{ ...row, gap: space[8] }}>
                    <Icon name="folder" size={icon.sm} tone="muted" />
                    <Label
                      variant="small"
                      weight={weight.strong}
                      lines={1}
                      style={{ flex: 1 }}
                    >
                      {repo().name}
                    </Label>
                    <If
                      when={current()}
                      else={
                        <Label variant="caption" tone="muted">
                          {uiText("none")}
                        </Label>
                      }
                    >
                      {(candidate) => (
                        <Badge
                          label={shortSha(candidate().commitSha)}
                          tone="blue"
                          variant="outline"
                          size="caption"
                        />
                      )}
                    </If>
                  </View>
                  <Label variant="caption" tone="muted" mono lines={1}>
                    {repo().path}
                  </Label>
                  <If when={priorCount() > 0}>
                    <Label variant="caption" tone="muted">
                      {uiText("requirementPriorCandidates", {
                        count: priorCount(),
                      })}
                    </Label>
                  </If>
                </View>
              );
            }}
          </Each>
        </InspectorSection>

        <InspectorSection
          label={uiText("requirementDocuments")}
          count={item().documents.length}
          action={
            host.can("requirements.putDocument") &&
            item().revision.version === item().currentRevision ? (
              <Button
                label={uiText("requirementAddDocument")}
                icon="plus"
                tone="ghost"
                size={control.sm}
                labelVariant="caption"
                onPress={() => attachingDocument.set(true)}
              />
            ) : undefined
          }
        >
          <If
            when={item().documents.length > 0}
            else={<InspectorEmpty text={uiText("requirementNoDocuments")} />}
          >
            <Each
              of={item().documents}
              key={(doc) => `${doc.documentId}:${doc.version}`}
            >
              {(doc) => (
                <View
                  role="button"
                  accessibilityLabel={`${doc().title} v${doc().version}`}
                  onPress={() => viewingDocument.set(doc())}
                  hoverStyle={{ backgroundColor: c().selected }}
                  focusVisibleStyle={focusRing(c(), "inset")}
                  style={{
                    ...row,
                    gap: space[8],
                    paddingVertical: space[8],
                    paddingHorizontal: space[12],
                    borderBottomWidth: 1,
                    borderColor: c().border,
                    backgroundColor: c().canvas,
                    cursor: "pointer",
                  }}
                >
                  <Icon name="file" size={icon.sm} tone="muted" />
                  <View style={{ flex: 1, minWidth: 0, gap: space[2] }}>
                    <View style={{ ...row, gap: space[4] }}>
                      <Label variant="small" lines={1} style={{ flex: 1 }}>
                        {doc().title}
                      </Label>
                      <Badge
                        label={uiText("requirementDocVersionTag", {
                          version: doc().version,
                        })}
                        variant="outline"
                        size="caption"
                      />
                    </View>
                    <Label variant="caption" tone="muted" lines={1}>
                      {[
                        uiText(documentKindLabelKey[doc().kind]),
                        uiText("requirementRevisionTag", {
                          version: doc().revision,
                        }),
                        doc().sourceVersion &&
                        doc().sourceVersion !== `v${doc().version}`
                          ? uiText("requirementDocSourceVersionTag", {
                              version: doc().sourceVersion,
                            })
                          : undefined,
                        relativeTime(doc().createdAt),
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </Label>
                  </View>
                  <Icon name="right" size={icon.sm} tone="muted" />
                </View>
              )}
            </Each>
          </If>
        </InspectorSection>

        <InspectorSection
          label={uiText("requirementDeliveries")}
          count={item().deliveries.length}
        >
          <If
            when={item().deliveries.length > 0}
            else={<InspectorEmpty text={uiText("requirementNoDeliveries")} />}
          >
            <Each of={item().deliveries} key={(delivery) => delivery.id}>
              {(delivery) => (
                <View
                  style={{
                    gap: space[4],
                    paddingVertical: space[8],
                    paddingHorizontal: space[12],
                    borderBottomWidth: 1,
                    borderColor: c().border,
                    backgroundColor: c().canvas,
                  }}
                >
                  <View style={{ ...row, gap: space[8] }}>
                    <Badge
                      label={uiText("requirementRevisionTag", {
                        version: delivery().revision,
                      })}
                      tone="green"
                      size="caption"
                    />
                    <Label variant="caption" tone="muted" style={{ flex: 1 }}>
                      {formatRequirementDate(
                        delivery().acceptedAt,
                        formatLocale(),
                      )}
                    </Label>
                    <Label variant="caption" tone="muted">
                      {uiText("requirementDeliveryEvidenceCount", {
                        count: delivery().evidenceIds.length,
                      })}
                    </Label>
                  </View>
                  <Label variant="small">{delivery().note}</Label>
                  <If when={delivery().candidates.length > 0}>
                    <Label variant="caption" tone="muted" mono>
                      {delivery()
                        .candidates.map((entry) => shortSha(entry.commitSha))
                        .join(" · ")}
                    </Label>
                  </If>
                </View>
              )}
            </Each>
          </If>
        </InspectorSection>
      </SmoothScroll>
    );
  }

  function MainBody(bodyProps: { item: RequirementDetail }) {
    const item = () => bodyProps.item;
    const isOlder = () => item().revision.version < item().currentRevision;
    const writable = () => isDetailWritable(item());
    const transitions = () => allowedStatusTransitions[item().status];
    const acceptReady = () =>
      canAcceptRequirement(item()) && host.can("requirements.accept");

    return (
      <SmoothScroll style={grow}>
        <View
          style={{
            width: "100%",
            maxWidth: specMaxWidth,
            alignSelf: "center",
            padding: phone() ? space[16] : space[24],
            gap: space[16],
          }}
        >
          <If when={isOlder()}>
            <Callout
              tone="warning"
              icon="warning"
              title={uiText("requirementViewingOlderRevision", {
                viewed: item().revision.version,
                current: item().currentRevision,
              })}
              description={uiText("requirementReadOnlyOlderHint")}
              actions={
                <Button
                  label={uiText("requirementJumpToLatest")}
                  size={control.sm}
                  onPress={() => props.onRevisionChange(undefined)}
                />
              }
            />
          </If>

          <If when={!isOlder() && item().status === "accepted"}>
            <Callout
              tone="success"
              icon="check"
              title={uiText("requirementStatusAccepted")}
              description={uiText("requirementAcceptedReadOnlyHint")}
            />
          </If>

          <View style={{ gap: space[8] }}>
            <View style={{ ...row, flexWrap: "wrap", gap: space[8] }}>
              <Label variant="caption" tone="muted" mono>
                {uiText("requirementNumberTitle", { number: item().number })}
              </Label>
              <Badge
                label={projectName(item().projectId)}
                icon="folder"
                variant="outline"
                size="caption"
              />
              <Badge
                label={
                  isOlder()
                    ? `${uiText("requirementRevisionTag", { version: item().revision.version })} / ${uiText("requirementRevisionTag", { version: item().currentRevision })}`
                    : `${uiText("requirementRevisionTag", { version: item().revision.version })} · ${uiText("requirementRevisionLatest")}`
                }
                tone={isOlder() ? "warning" : "blue"}
                size="caption"
              />
              <Badge
                label={uiText(
                  "requirementAcceptanceProgress",
                  item().acceptance,
                )}
                tone={
                  item().acceptance.total > 0 &&
                  item().acceptance.met === item().acceptance.total
                    ? "green"
                    : "neutral"
                }
                size="caption"
              />
            </View>

            <Label variant="title" weight={weight.strong}>
              {item().revision.title}
            </Label>

            <View style={{ ...row, flexWrap: "wrap", gap: space[8] }}>
              <If
                when={
                  !isOlder() &&
                  transitions().length > 0 &&
                  host.can("requirements.setStatus")
                }
                else={
                  <Badge
                    label={requirementStatusLabel(item().status)}
                    tone={requirementStatusMeta[item().status].tone}
                  />
                }
              >
                <ActionMenu
                  label={uiText("requirementStatusLabel")}
                  value={requirementStatusLabel(item().status)}
                  disabled={statusBusy()}
                  triggerStyle={{ height: control.md }}
                >
                  <Each of={transitions()} key={(status) => status}>
                    {(status) => (
                      <ActionItem
                        label={requirementStatusLabel(status())}
                        onSelect={() => void changeStatus(status())}
                      />
                    )}
                  </Each>
                </ActionMenu>
              </If>

              <If when={!isOlder() && host.can("requirements.revise")}>
                <Button
                  label={uiText("reviseRequirement")}
                  icon="pencil"
                  size={control.md}
                  onPress={() => revising.set(true)}
                />
              </If>

              <If when={!isOlder() && host.can("requirements.accept")}>
                <Button
                  label={uiText("requirementAcceptDelivery")}
                  icon="check"
                  tone={acceptReady() ? "primary" : "plain"}
                  size={control.md}
                  disabled={!acceptReady()}
                  tooltip={
                    acceptReady()
                      ? undefined
                      : uiText("requirementAcceptBlockedHint")
                  }
                  onPress={() => accepting.set(true)}
                />
              </If>
            </View>
          </View>

          <View
            style={{
              borderWidth: 1,
              borderColor: c().border,
              backgroundColor: c().surface,
            }}
          >
            <View
              style={{
                ...row,
                justifyContent: "space-between",
                gap: space[8],
                paddingHorizontal: space[12],
                paddingVertical: space[8],
                borderBottomWidth: 1,
                borderColor: c().border,
              }}
            >
              <Caption text={uiText("requirementSpecSection")} />
              <Label variant="caption" tone="muted" lines={1}>
                {`${item().revision.changeNote} · ${formatRequirementDate(item().revision.createdAt, formatLocale())}`}
              </Label>
            </View>
            <View style={{ padding: space[16], backgroundColor: c().canvas }}>
              <Markdown value={item().revision.spec} />
            </View>
          </View>

          <View style={{ gap: space[8] }}>
            <View style={{ ...row, justifyContent: "space-between" }}>
              <View style={{ ...row, gap: space[8] }}>
                <Caption text={uiText("requirementCriteriaLabel")} />
                <Label variant="caption" tone="muted">
                  {uiText("requirementAcceptanceProgress", item().acceptance)}
                </Label>
              </View>
            </View>

            <If
              when={item().items.length > 0}
              else={
                <View
                  style={{
                    padding: space[12],
                    borderWidth: 1,
                    borderColor: c().border,
                    backgroundColor: c().surface,
                  }}
                >
                  <Label variant="small" tone="muted">
                    {uiText("requirementNoCriteria")}
                  </Label>
                </View>
              }
            >
              <View
                style={{
                  borderWidth: 1,
                  borderColor: c().border,
                  backgroundColor: c().canvas,
                }}
              >
                <Each of={item().items} key={(criterion) => criterion.id}>
                  {(criterion, index) => {
                    const evidenceForCriterion = () =>
                      item().evidence.filter(
                        (entry) => entry.acceptanceId === criterion().id,
                      );
                    const hasStale = () =>
                      evidenceForCriterion().some((entry) =>
                        isEvidenceStale(evidenceFreshness(entry, item())),
                      );
                    return (
                      <View
                        style={{
                          padding: space[12],
                          gap: space[8],
                          borderTopWidth: index() > 0 ? 1 : 0,
                          borderColor: c().border,
                        }}
                      >
                        <View
                          style={{
                            ...row,
                            alignItems: "flex-start",
                            gap: space[8],
                          }}
                        >
                          <View style={{ flex: 1, minWidth: 0, gap: space[4] }}>
                            <Label variant="body" weight={weight.strong}>
                              {criterion().title}
                            </Label>
                            <If when={criterion().description}>
                              <Label variant="small" tone="mutedInk">
                                {criterion().description}
                              </Label>
                            </If>
                          </View>
                          <Badge
                            label={criterionStateLabel(criterion().state)}
                            tone={criterionStateMeta[criterion().state].tone}
                            size="caption"
                          />
                        </View>

                        <View
                          style={{ ...row, flexWrap: "wrap", gap: space[8] }}
                        >
                          <Each
                            of={criterion().taskIds}
                            key={(taskId) => taskId}
                          >
                            {(taskId) => {
                              const link = () =>
                                item().tasks.find((t) => t.taskId === taskId());
                              return (
                                <Button
                                  label={
                                    link()
                                      ? `#${link()!.taskNumber} ${link()!.title}`
                                      : taskId()
                                  }
                                  icon="tasks"
                                  end="right"
                                  tone="plain"
                                  size={control.sm}
                                  labelVariant="caption"
                                  onPress={() => props.onOpenTask(taskId())}
                                />
                              );
                            }}
                          </Each>

                          <If
                            when={
                              writable() &&
                              host.can("requirements.linkCriterion")
                            }
                          >
                            <Button
                              label={uiText("requirementLinkCriterionTask")}
                              icon="link"
                              tone="ghost"
                              size={control.sm}
                              labelVariant="caption"
                              onPress={() =>
                                linkingTask.set({
                                  criterionId: criterion().id,
                                })
                              }
                            />
                          </If>

                          <If when={hasStale()}>
                            <Badge
                              label={uiText("requirementEvidenceStale")}
                              tone="warning"
                              icon="warning"
                              size="caption"
                            />
                          </If>
                        </View>
                      </View>
                    );
                  }}
                </Each>
              </View>
            </If>
          </View>

          <View style={{ gap: space[8] }}>
            <View style={{ ...row, gap: space[8] }}>
              <Caption text={uiText("requirementRevisionHistory")} />
              <Label variant="caption" tone="muted">
                {item().revisions.length}
              </Label>
            </View>
            <View
              style={{
                borderWidth: 1,
                borderColor: c().border,
                backgroundColor: c().canvas,
              }}
            >
              <Each of={item().revisions} key={(rev) => rev.id}>
                {(rev, index) => {
                  const selected = () =>
                    rev().version === item().revision.version;
                  const latest = () => rev().version === item().currentRevision;
                  return (
                    <View
                      role="button"
                      accessibilityLabel={`${uiText("requirementRevisionLabel", { version: rev().version })} · ${rev().title}`}
                      accessibilityState={{ selected: selected() }}
                      onPress={() =>
                        props.onRevisionChange(
                          latest() ? undefined : rev().version,
                        )
                      }
                      hoverStyle={{ backgroundColor: c().selected }}
                      focusVisibleStyle={focusRing(c(), "inset")}
                      style={{
                        ...row,
                        gap: space[8],
                        paddingVertical: space[8],
                        paddingHorizontal: space[12],
                        borderTopWidth: index() > 0 ? 1 : 0,
                        borderLeftWidth: selected() ? border.thick : 0,
                        borderLeftColor: selected() ? c().blue : "transparent",
                        borderColor: c().border,
                        backgroundColor: selected() ? c().selected : c().canvas,
                        cursor: "pointer",
                      }}
                    >
                      <Badge
                        label={uiText("requirementRevisionTag", {
                          version: rev().version,
                        })}
                        tone={latest() ? "blue" : "neutral"}
                        variant={selected() ? "soft" : "outline"}
                        size="caption"
                      />
                      <View style={{ flex: 1, minWidth: 0, gap: space[2] }}>
                        <View style={{ ...row, gap: space[8] }}>
                          <Label
                            variant="small"
                            weight={selected() ? weight.strong : weight.regular}
                            lines={1}
                            style={{ flex: 1 }}
                          >
                            {rev().changeNote}
                          </Label>
                          <If when={latest()}>
                            <Badge
                              label={uiText("requirementRevisionLatest")}
                              tone="blue"
                              variant="outline"
                              size="caption"
                            />
                          </If>
                          <If when={selected() && !latest()}>
                            <Badge
                              label={uiText("requirementRevisionViewing")}
                              tone="warning"
                              size="caption"
                            />
                          </If>
                        </View>
                        <Label variant="caption" tone="muted" lines={1}>
                          {`${rev().title} · ${formatRequirementDate(rev().createdAt, formatLocale())}`}
                        </Label>
                      </View>
                    </View>
                  );
                }}
              </Each>
            </View>
          </View>
        </View>
      </SmoothScroll>
    );
  }

  return (
    <View style={{ ...grow, backgroundColor: c().canvas }}>
      <Header
        title={
          detail()
            ? `${uiText("requirementNumberTitle", { number: detail()!.number })} · ${detail()!.revision.title}`
            : uiText("requirementsTitle")
        }
        layout={props.layout}
        onBack={props.onBack}
      >
        <If when={detail() && desktop()}>
          <Button
            label={uiText(
              inspectorOpen()
                ? "requirementHideInspector"
                : "requirementShowInspector",
            )}
            tooltip={uiText(
              inspectorOpen()
                ? "requirementHideInspector"
                : "requirementShowInspector",
            )}
            icon="sidebar"
            iconOnly
            tone="ghost"
            expanded={inspectorOpen()}
            onPress={() => inspectorOpen.set(!inspectorOpen())}
          />
        </If>
        <If when={detail() && props.layout === "tablet"}>
          <Button
            label={uiText("requirementInspector")}
            icon="sidebar"
            tone="plain"
            size={control.sm}
            labelVariant="caption"
            onPress={() => drawerOpen.set(true)}
          />
        </If>
      </Header>

      <If
        when={loading() ? undefined : detail()}
        else={
          <EmptyState
            size="page"
            status={loading() ? "loading" : "error"}
            loading={
              <DetailSkeleton label={uiText("requirementDetailLoading")} />
            }
            error={
              notFound()
                ? {
                    art: "requirements",
                    tone: "quiet",
                    title: uiText("requirementNotFound"),
                    description: uiText("requirementNotFoundHint"),
                    actions: props.onBack
                      ? [
                          {
                            label: uiText("requirementBackToList"),
                            icon: "arrowLeft",
                            onPress: props.onBack,
                          },
                        ]
                      : undefined,
                  }
                : {
                    title: uiText("requirementDetailError"),
                    description: loadError() || undefined,
                    retry: reload,
                  }
            }
            empty={{ title: uiText("requirementSelectHint") }}
          />
        }
      >
        {(item) => (
          <>
            <If when={phone()}>
              <Tabs
                options={[
                  {
                    value: "spec" as const,
                    label: uiText("requirementSpecTab"),
                  },
                  {
                    value: "traceability" as const,
                    label: uiText("requirementInspector"),
                    count: item().evidence.length + item().tasks.length,
                  },
                ]}
                value={phoneTab()}
                stretch
                onChange={phoneTab.set}
              />
            </If>

            <View style={{ ...row, ...grow, alignItems: "stretch" }}>
              <If when={!phone() || phoneTab() === "spec"}>
                <View style={grow}>
                  <MainBody item={item()} />
                </View>
              </If>
              <If when={phone() && phoneTab() === "traceability"}>
                <View style={{ ...grow, backgroundColor: c().surface }}>
                  <InspectorBody item={item()} />
                </View>
              </If>
              <If when={desktop() && inspectorOpen()}>
                <View
                  style={{
                    width: inspectorWidth,
                    flexShrink: 0,
                    borderLeftWidth: 1,
                    borderColor: c().border,
                    backgroundColor: c().surface,
                  }}
                >
                  <InspectorBody item={item()} />
                </View>
              </If>
            </View>

            <If when={props.layout === "tablet" && drawerOpen()}>
              <Modal
                title={uiText("requirementInspector")}
                side
                width={dialogWidth.md}
                height="100%"
                onClose={() => drawerOpen.set(false)}
              >
                <View style={{ ...grow, backgroundColor: c().surface }}>
                  <InspectorBody item={item()} />
                </View>
              </Modal>
            </If>

            <If when={revising()}>
              <ReviseRequirementModal
                detail={item()}
                phone={phone()}
                onRevised={(updated) => {
                  revising.set(false);
                  detail.set(updated);
                  props.onRevisionChange(undefined);
                }}
                onClose={() => revising.set(false)}
              />
            </If>

            <If when={accepting()}>
              <AcceptDeliveryModal
                detail={item()}
                phone={phone()}
                onAccepted={() => {
                  accepting.set(false);
                  reload();
                }}
                onClose={() => accepting.set(false)}
              />
            </If>

            <If when={viewingEvidence()}>
              {(evidence) => (
                <EvidenceDetailModal
                  detail={item()}
                  evidence={evidence()}
                  phone={phone()}
                  onOpenTask={props.onOpenTask}
                  onRevoked={() => {
                    viewingEvidence.set(undefined);
                    reload();
                  }}
                  onClose={() => viewingEvidence.set(undefined)}
                />
              )}
            </If>

            <If when={viewingDocument()}>
              {(doc) => (
                <DocumentViewerModal
                  requirementId={item().id}
                  document={doc()}
                  phone={phone()}
                  onClose={() => viewingDocument.set(undefined)}
                />
              )}
            </If>

            <If when={attachingDocument()}>
              <AttachDocumentModal
                detail={item()}
                phone={phone()}
                onSaved={() => {
                  attachingDocument.set(false);
                  reload();
                }}
                onClose={() => attachingDocument.set(false)}
              />
            </If>

            <If when={linkingTask()}>
              {(target) => (
                <LinkTaskModal
                  detail={item()}
                  criterionId={target().criterionId}
                  phone={phone()}
                  onLinked={(updated) => {
                    linkingTask.set(undefined);
                    detail.set(updated);
                  }}
                  onClose={() => linkingTask.set(undefined)}
                />
              )}
            </If>

            <If when={addingRepo()}>
              <AddRepositoryModal
                detail={item()}
                phone={phone()}
                onAdded={() => {
                  addingRepo.set(false);
                  reload();
                }}
                onClose={() => addingRepo.set(false)}
              />
            </If>

            <If when={settingCandidate()}>
              <SetCandidateModal
                detail={item()}
                phone={phone()}
                onUpdated={(updated) => {
                  settingCandidate.set(false);
                  detail.set(updated);
                }}
                onClose={() => settingCandidate.set(false)}
              />
            </If>

            <If when={recordingEvidence()}>
              <RecordEvidenceModal
                detail={item()}
                phone={phone()}
                onRecorded={() => {
                  recordingEvidence.set(false);
                  reload();
                }}
                onClose={() => recordingEvidence.set(false)}
              />
            </If>
          </>
        )}
      </If>
    </View>
  );
}

function InspectorSection(props: {
  label: string;
  count: number;
  accent?: "warning" | "blue";
  action?: JSX.Element;
  children?: JSX.Element;
}) {
  const c = colors();
  return (
    <View>
      <View
        style={{
          ...row,
          height: space[32],
          paddingHorizontal: space[12],
          gap: space[8],
          borderBottomWidth: 1,
          borderColor: c().border,
          backgroundColor: c().surface,
        }}
      >
        <If when={props.accent}>
          <StatusDot
            color={props.accent === "warning" ? c().warning : c().blue}
          />
        </If>
        <Caption text={props.label} style={{ flex: 1 }} />
        <If when={props.count > 0}>
          <Label variant="caption" tone="muted">
            {props.count}
          </Label>
        </If>
        {props.action}
      </View>
      {props.children}
    </View>
  );
}

function InspectorEmpty(props: { text: string }) {
  const c = colors();
  return (
    <View
      style={{
        paddingVertical: space[12],
        paddingHorizontal: space[12],
        borderBottomWidth: 1,
        borderColor: c().border,
      }}
    >
      <Label variant="caption" tone="muted">
        {props.text}
      </Label>
    </View>
  );
}
