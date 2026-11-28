import type {
  BoardTaskDetail,
  ProjectResults,
  RequirementDetail,
  RequirementDocumentKind,
  RequirementDocumentVersion,
  RequirementEvidence,
  RequirementEvidenceKind,
  RequirementEvidenceVerdict,
  RequirementItemInput,
  RequirementResults,
  RequirementRunKind,
} from "@eta/client-contracts";
import type { RunnerDelivery } from "../../services/workbench-types";
import {
  REQUIREMENT_DOCUMENT_KINDS,
  REQUIREMENT_EVIDENCE_KINDS,
  REQUIREMENT_RUN_KINDS,
} from "@eta/client-contracts";
import { cleanup, effect, signal, View } from "nsh";
import {
  ActionItem,
  ActionMenu,
  Button,
  colors,
  dialogWidth,
  Field,
  focusRing,
  grow,
  Icon,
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
import { control, icon, space, weight } from "../../components/tokens";
import { formatLocale, uiText } from "../../i18n";
import { follow, useHost } from "../../services/host";
import { problemText } from "../../services/problem-text";
import { Badge, Callout, CopyButton, FormField, Segmented } from "../../ui";
import {
  activeCandidatesByRepo,
  documentKindLabelKey,
  evidenceFreshness,
  evidenceKindLabelKey,
  evidenceStaleReason,
  formatRequirementDate,
  isEvidenceStale,
  shortSha,
} from "./helpers";

const modalBodyMaxHeight = 520;
const multilineHeight = 144;
const docViewerHeight = 520;
const metaLabelWidth = 108;

interface CriterionDraft {
  key: string;
  id?: string;
  originalTitle?: string;
  originalDescription?: string;
  originallyPassed?: boolean;
  title: string;
  description: string;
  carryEvidence: boolean;
}

let draftCounter = 0;
function nextDraftKey() {
  draftCounter += 1;
  return `criterion-draft-${draftCounter}`;
}

export function NewRequirementModal(props: {
  phone: boolean;
  defaultProjectId?: string;
  onCreated: (detail: RequirementDetail) => void;
  onClose: () => void;
}) {
  const host = useHost();
  const c = colors();
  const type = textFaces();
  const projects = () => host.workspaceProjects();
  const pickedProjectId = signal(props.defaultProjectId ?? "");
  const effectiveProjectId = () => {
    const chosen = pickedProjectId();
    const all = projects();
    if (chosen && all.some((entry) => entry.id === chosen)) return chosen;
    return all[0]?.id ?? "";
  };
  const selectedProject = () =>
    projects().find((entry) => entry.id === effectiveProjectId());
  const addingProject = signal(false);
  const newProjectPath = signal("");
  const newProjectName = signal("");
  const creatingProject = signal(false);

  const title = signal("");
  const spec = signal("");
  const changeNote = signal("");
  const criteria = signal<CriterionDraft[]>([
    { key: nextDraftKey(), title: "", description: "", carryEvidence: false },
  ]);
  const busy = signal(false);
  const submitError = signal("");

  const canCreate = () =>
    Boolean(effectiveProjectId() && title().trim() && spec().trim() && !busy());

  async function createProject() {
    const path = newProjectPath().trim();
    if (!path || creatingProject()) return;
    creatingProject.set(true);
    submitError.set("");
    try {
      const result = await host.call<ProjectResults["create"]>(
        "projects",
        "create",
        {
          path,
          ...(newProjectName().trim() ? { name: newProjectName().trim() } : {}),
        },
      );
      pickedProjectId.set(result.project.id);
      newProjectPath.set("");
      newProjectName.set("");
      addingProject.set(false);
    } catch (problem) {
      submitError.set(problemText(problem));
    } finally {
      creatingProject.set(false);
    }
  }

  function addCriterion() {
    criteria.update((list) => [
      ...list,
      { key: nextDraftKey(), title: "", description: "", carryEvidence: false },
    ]);
  }

  function updateCriterion(
    key: string,
    patch: Partial<Pick<CriterionDraft, "title" | "description">>,
  ) {
    criteria.update((list) =>
      list.map((entry) => (entry.key === key ? { ...entry, ...patch } : entry)),
    );
  }

  function removeCriterion(key: string) {
    criteria.update((list) => list.filter((entry) => entry.key !== key));
  }

  async function submit() {
    if (!canCreate()) return;
    busy.set(true);
    submitError.set("");
    try {
      const items: RequirementItemInput[] = criteria()
        .filter((entry) => entry.title.trim().length > 0)
        .map((entry) => ({
          title: entry.title.trim(),
          ...(entry.description.trim()
            ? { description: entry.description.trim() }
            : {}),
        }));
      const created = await host.call<RequirementResults["create"]>(
        "requirements",
        "create",
        {
          projectId: effectiveProjectId(),
          title: title().trim(),
          spec: spec().trim(),
          ...(changeNote().trim() ? { changeNote: changeNote().trim() } : {}),
          ...(items.length ? { items } : {}),
        },
      );
      showToast({
        title: uiText("requirementCreatedToast", { number: created.number }),
      });
      props.onCreated(created);
    } catch (problem) {
      submitError.set(problemText(problem));
    } finally {
      busy.set(false);
    }
  }

  return (
    <Modal
      title={uiText("newRequirement")}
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
            label={uiText("requirementProjectLabel")}
            hint={
              selectedProject()?.display ??
              (projects().length ? undefined : uiText("requirementNoProjects"))
            }
          >
            <View style={{ ...row, gap: space[8], flexWrap: "wrap" }}>
              <View style={{ flex: 1, minWidth: 0 }}>
                <ActionMenu
                  label={uiText("requirementProjectLabel")}
                  value={
                    selectedProject()?.name ?? uiText("requirementNoProjects")
                  }
                  truncateValue
                  disabled={!projects().length}
                  empty={
                    projects().length
                      ? undefined
                      : uiText("requirementNoProjects")
                  }
                  triggerStyle={{ width: "100%", height: control.lg }}
                >
                  <Each of={projects()} key={(project) => project.id}>
                    {(project) => (
                      <ActionItem
                        label={project().name}
                        detail={project().display}
                        checked={effectiveProjectId() === project().id}
                        onSelect={() => pickedProjectId.set(project().id)}
                      />
                    )}
                  </Each>
                </ActionMenu>
              </View>
              <If when={host.can("projects.create")}>
                <Button
                  label={uiText("requirementAddProject")}
                  icon="plus"
                  size={control.lg}
                  onPress={() => addingProject.set(!addingProject())}
                />
              </If>
            </View>
          </FormField>

          <If when={addingProject() && host.can("projects.create")}>
            <View
              style={{
                padding: space[12],
                gap: space[8],
                borderWidth: 1,
                borderColor: c().border,
                backgroundColor: c().surface,
              }}
            >
              <Field
                label={uiText("directoryPath")}
                placeholder={uiText("requirementProjectPathPlaceholder")}
                value={newProjectPath()}
                onChange={newProjectPath.set}
                compact
              />
              <Field
                label={uiText("name")}
                placeholder={uiText("requirementProjectNamePlaceholder")}
                value={newProjectName()}
                onChange={newProjectName.set}
                compact
              />
              <View
                style={{ ...row, justifyContent: "flex-end", gap: space[8] }}
              >
                <Button
                  label={uiText("cancel")}
                  tone="ghost"
                  size={control.sm}
                  onPress={() => addingProject.set(false)}
                />
                <Button
                  label={uiText("requirementCreateProject")}
                  tone="primary"
                  size={control.sm}
                  busy={creatingProject()}
                  disabled={!newProjectPath().trim() || creatingProject()}
                  onPress={() => void createProject()}
                />
              </View>
            </View>
          </If>

          <FormField label={uiText("requirementTitleLabel")}>
            <Field
              label={uiText("requirementTitleLabel")}
              placeholder={uiText("requirementTitlePlaceholder")}
              value={title()}
              onChange={title.set}
            />
          </FormField>

          <FormField label={uiText("requirementSpecLabel")}>
            <Field
              label={uiText("requirementSpecLabel")}
              placeholder={uiText("requirementSpecPlaceholder")}
              value={spec()}
              onChange={spec.set}
              multiline
              style={{
                height: multilineHeight,
                paddingVertical: space[8],
                ...textStyle(type("small"), "prose"),
              }}
            />
          </FormField>

          <FormField label={uiText("requirementChangeNoteLabel")}>
            <Field
              label={uiText("requirementChangeNoteLabel")}
              placeholder={uiText("requirementChangeNoteInitialPlaceholder")}
              value={changeNote()}
              onChange={changeNote.set}
            />
          </FormField>

          <View style={{ gap: space[8] }}>
            <View style={{ ...row, justifyContent: "space-between" }}>
              <Label variant="small" weight={weight.strong}>
                {uiText("requirementCriteriaLabel")}
              </Label>
              <Button
                label={uiText("requirementAddCriterion")}
                icon="plus"
                tone="plain"
                size={control.sm}
                onPress={addCriterion}
              />
            </View>
            <Each of={criteria()} key={(entry) => entry.key}>
              {(entry) => (
                <View
                  style={{
                    padding: space[8],
                    gap: space[8],
                    borderWidth: 1,
                    borderColor: c().border,
                    backgroundColor: c().surface,
                  }}
                >
                  <View style={{ ...row, gap: space[8] }}>
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <Field
                        label={uiText("requirementCriterionTitle")}
                        placeholder={uiText("requirementCriterionTitle")}
                        value={entry().title}
                        compact
                        onChange={(value) =>
                          updateCriterion(entry().key, { title: value })
                        }
                      />
                    </View>
                    <Button
                      label={uiText("requirementDeleteCriterion")}
                      icon="close"
                      iconOnly
                      tone="ghost"
                      size={control.sm}
                      onPress={() => removeCriterion(entry().key)}
                    />
                  </View>
                  <Field
                    label={uiText("requirementCriterionDescription")}
                    placeholder={uiText("requirementCriterionDescription")}
                    value={entry().description}
                    compact
                    onChange={(value) =>
                      updateCriterion(entry().key, { description: value })
                    }
                  />
                </View>
              )}
            </Each>
          </View>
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
          label={uiText("createRequirement")}
          tone="primary"
          busy={busy()}
          disabled={!canCreate()}
          onPress={() => void submit()}
        />
      </View>
    </Modal>
  );
}

export function ReviseRequirementModal(props: {
  detail: RequirementDetail;
  phone: boolean;
  onRevised: (detail: RequirementDetail) => void;
  onClose: () => void;
}) {
  const host = useHost();
  const c = colors();
  const type = textFaces();
  const title = signal(props.detail.revision.title);
  const spec = signal(props.detail.revision.spec);
  const changeNote = signal("");
  const criteria = signal<CriterionDraft[]>(
    props.detail.items.map((item) => ({
      key: item.id,
      id: item.id,
      originalTitle: item.title,
      originalDescription: item.description,
      originallyPassed: item.state === "passed",
      title: item.title,
      description: item.description,
      carryEvidence: item.state === "passed",
    })),
  );
  const busy = signal(false);
  const submitError = signal("");

  const isUnchangedCriterion = (entry: CriterionDraft) =>
    Boolean(
      entry.id &&
        entry.title.trim() === (entry.originalTitle ?? "") &&
        entry.description.trim() === (entry.originalDescription ?? ""),
    );

  const canSave = () =>
    Boolean(title().trim() && spec().trim() && changeNote().trim() && !busy());

  function addCriterion() {
    criteria.update((list) => [
      ...list,
      { key: nextDraftKey(), title: "", description: "", carryEvidence: false },
    ]);
  }

  function updateCriterion(
    key: string,
    patch: Partial<
      Pick<CriterionDraft, "title" | "description" | "carryEvidence">
    >,
  ) {
    criteria.update((list) =>
      list.map((entry) => (entry.key === key ? { ...entry, ...patch } : entry)),
    );
  }

  function removeCriterion(key: string) {
    criteria.update((list) => list.filter((entry) => entry.key !== key));
  }

  async function submit() {
    if (!canSave()) return;
    busy.set(true);
    submitError.set("");
    try {
      const kept = criteria().filter((entry) => entry.title.trim().length > 0);
      const items: RequirementItemInput[] = kept.map((entry) => ({
        ...(entry.id ? { id: entry.id } : {}),
        title: entry.title.trim(),
        ...(entry.description.trim()
          ? { description: entry.description.trim() }
          : {}),
      }));
      const carryEvidenceFor = kept
        .filter(
          (entry) =>
            entry.id &&
            entry.originallyPassed &&
            entry.carryEvidence &&
            isUnchangedCriterion(entry),
        )
        .map((entry) => entry.id!);
      const revised = await host.call<RequirementResults["revise"]>(
        "requirements",
        "revise",
        {
          requirementId: props.detail.id,
          expectedRevision: props.detail.currentRevision,
          title: title().trim(),
          spec: spec().trim(),
          changeNote: changeNote().trim(),
          items,
          ...(carryEvidenceFor.length ? { carryEvidenceFor } : {}),
        },
      );
      showToast({
        title: uiText("requirementRevisedToast", {
          version: revised.currentRevision,
        }),
      });
      props.onRevised(revised);
    } catch (problem) {
      submitError.set(problemText(problem));
    } finally {
      busy.set(false);
    }
  }

  return (
    <Modal
      title={`${uiText("reviseRequirement")} · ${uiText("requirementRevisionTag", { version: props.detail.currentRevision + 1 })}`}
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

          <FormField label={uiText("requirementTitleLabel")}>
            <Field
              label={uiText("requirementTitleLabel")}
              value={title()}
              onChange={title.set}
            />
          </FormField>

          <FormField label={uiText("requirementChangeNoteLabel")}>
            <Field
              label={uiText("requirementChangeNoteLabel")}
              placeholder={uiText("requirementChangeNotePlaceholder")}
              value={changeNote()}
              onChange={changeNote.set}
            />
          </FormField>

          <FormField label={uiText("requirementSpecLabel")}>
            <Field
              label={uiText("requirementSpecLabel")}
              value={spec()}
              onChange={spec.set}
              multiline
              style={{
                height: multilineHeight,
                paddingVertical: space[8],
                ...textStyle(type("small"), "prose"),
              }}
            />
          </FormField>

          <View style={{ gap: space[8] }}>
            <View style={{ ...row, justifyContent: "space-between" }}>
              <Label variant="small" weight={weight.strong}>
                {uiText("requirementCriteriaLabel")}
              </Label>
              <Button
                label={uiText("requirementAddCriterion")}
                icon="plus"
                tone="plain"
                size={control.sm}
                onPress={addCriterion}
              />
            </View>
            <Label variant="caption" tone="muted">
              {uiText("requirementCarryEvidenceHint")}
            </Label>
            <Each of={criteria()} key={(entry) => entry.key}>
              {(entry) => {
                const unchanged = () => isUnchangedCriterion(entry());
                const canCarry = () =>
                  Boolean(entry().originallyPassed && unchanged());
                return (
                  <View
                    style={{
                      padding: space[8],
                      gap: space[8],
                      borderWidth: 1,
                      borderColor: c().border,
                      backgroundColor: c().surface,
                    }}
                  >
                    <View style={{ ...row, gap: space[8] }}>
                      <View style={{ flex: 1, minWidth: 0 }}>
                        <Field
                          label={uiText("requirementCriterionTitle")}
                          placeholder={uiText("requirementCriterionTitle")}
                          value={entry().title}
                          compact
                          onChange={(value) =>
                            updateCriterion(entry().key, { title: value })
                          }
                        />
                      </View>
                      <Button
                        label={uiText("requirementDeleteCriterion")}
                        icon="close"
                        iconOnly
                        tone="ghost"
                        size={control.sm}
                        onPress={() => removeCriterion(entry().key)}
                      />
                    </View>
                    <Field
                      label={uiText("requirementCriterionDescription")}
                      placeholder={uiText("requirementCriterionDescription")}
                      value={entry().description}
                      compact
                      onChange={(value) =>
                        updateCriterion(entry().key, { description: value })
                      }
                    />
                    <If when={entry().originallyPassed}>
                      <If
                        when={canCarry()}
                        else={
                          <Label variant="caption" tone="warningInk">
                            {uiText("requirementCriterionChangedNotice")}
                          </Label>
                        }
                      >
                        <CheckControl
                          label={uiText("requirementCarryEvidence")}
                          checked={entry().carryEvidence}
                          size={icon.sm}
                          style={{ ...row, gap: space[8] }}
                          onChange={(checked) =>
                            updateCriterion(entry().key, {
                              carryEvidence: checked,
                            })
                          }
                        >
                          <Label variant="caption" tone="mutedInk">
                            {uiText("requirementCarryEvidence")}
                          </Label>
                        </CheckControl>
                      </If>
                    </If>
                  </View>
                );
              }}
            </Each>
          </View>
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
          label={uiText("reviseRequirement")}
          tone="primary"
          busy={busy()}
          disabled={!canSave()}
          onPress={() => void submit()}
        />
      </View>
    </Modal>
  );
}

export function EvidenceDetailModal(props: {
  detail: RequirementDetail;
  evidence: RequirementEvidence;
  phone: boolean;
  onOpenTask: (taskId: string) => void;
  onRevoked: () => void;
  onClose: () => void;
}) {
  const host = useHost();
  const c = colors();
  const revoking = signal(false);
  const showRevokeForm = signal(false);
  const revokeReason = signal("");
  const revokeError = signal("");

  const freshness = () => evidenceFreshness(props.evidence, props.detail);
  const stale = () => isEvidenceStale(freshness());
  const criterion = () =>
    props.detail.items.find((item) => item.id === props.evidence.acceptanceId);
  const taskLink = () =>
    props.detail.tasks.find((item) => item.taskId === props.evidence.taskId);
  const repository = () =>
    props.detail.repositories.find(
      (item) => item.id === props.evidence.repositoryId,
    );

  async function submitRevoke() {
    const reason = revokeReason().trim();
    if (!reason || revoking()) return;
    revoking.set(true);
    revokeError.set("");
    try {
      await host.call<RequirementResults["revokeEvidence"]>(
        "requirements",
        "revokeEvidence",
        {
          requirementId: props.detail.id,
          evidenceId: props.evidence.id,
          reason,
        },
      );
      showToast({ title: uiText("requirementEvidenceRevokedToast") });
      props.onRevoked();
    } catch (problem) {
      revokeError.set(problemText(problem));
    } finally {
      revoking.set(false);
    }
  }

  return (
    <Modal
      title={uiText("requirementEvidenceDetail")}
      width={dialogWidth.lg}
      phone={props.phone}
      sheet={props.phone}
      onClose={props.onClose}
    >
      <SmoothScroll style={{ maxHeight: modalBodyMaxHeight }}>
        <View style={{ padding: space[16], gap: space[12] }}>
          <View style={{ ...row, flexWrap: "wrap", gap: space[8] }}>
            <Badge
              label={
                props.evidence.revoked
                  ? uiText("requirementEvidenceRevoked")
                  : props.evidence.verdict === "passed"
                    ? uiText("requirementEvidencePassed")
                    : uiText("requirementEvidenceFailed")
              }
              tone={
                props.evidence.revoked
                  ? "neutral"
                  : props.evidence.verdict === "passed"
                    ? "green"
                    : "red"
              }
            />
            <Badge
              label={uiText(evidenceKindLabelKey[props.evidence.kind])}
              variant="outline"
            />
            <Badge
              label={
                props.evidence.runKind === "runner_delivery"
                  ? uiText("runnerKindDelivery")
                  : uiText("runnerKindCodex")
              }
              tone={
                props.evidence.runKind === "runner_delivery"
                  ? "blue"
                  : "neutral"
              }
              variant="outline"
            />
            <Badge
              label={uiText("requirementRevisionTag", {
                version: props.evidence.revision,
              })}
              tone={
                props.evidence.revision < props.detail.currentRevision
                  ? "warning"
                  : "blue"
              }
              variant="outline"
            />
            <If when={stale()}>
              <Badge
                label={uiText("requirementEvidenceStale")}
                tone="warning"
                icon="warning"
              />
            </If>
            <If when={props.evidence.carriedFrom}>
              <Badge
                label={uiText("requirementEvidenceCarried")}
                tone="blue"
                variant="outline"
              />
            </If>
          </View>

          <If when={stale()}>
            <Callout
              tone="warning"
              icon="warning"
              title={uiText("requirementEvidenceStale")}
              description={evidenceStaleReason(freshness())}
            />
          </If>

          <If when={props.evidence.revoked}>
            {(revoked) => (
              <Callout
                tone="danger"
                icon="warning"
                title={uiText("requirementEvidenceRevoked")}
                description={`${revoked().reason} · ${formatRequirementDate(revoked().at, formatLocale())}`}
              />
            )}
          </If>

          <View
            style={{
              padding: space[12],
              gap: space[8],
              borderWidth: 1,
              borderColor: c().border,
              backgroundColor: c().surface,
            }}
          >
            <DetailMetaRow
              label={uiText("requirementEvidenceRevisionLabel")}
              value={
                props.evidence.revision < props.detail.currentRevision
                  ? `${uiText("requirementRevisionLabel", { version: props.evidence.revision })} (${uiText("requirementRevisionLatest")}: ${uiText("requirementRevisionTag", { version: props.detail.currentRevision })})`
                  : uiText("requirementRevisionLabel", {
                      version: props.evidence.revision,
                    })
              }
            />
            <DetailMetaRow
              label={uiText("requirementEvidenceCriterionLabel")}
              value={criterion()?.title ?? props.evidence.acceptanceId}
            />
            <View style={{ ...row, alignItems: "center", gap: space[8] }}>
              <Label
                variant="caption"
                tone="muted"
                style={{ width: metaLabelWidth, flexShrink: 0 }}
              >
                {uiText("requirementEvidenceCommitLabel")}
              </Label>
              <Label
                variant="caption"
                mono
                lines={1}
                style={{ flex: 1, minWidth: 0 }}
              >
                {props.evidence.commitSha}
              </Label>
              <CopyButton
                value={props.evidence.commitSha}
                label={uiText("copy")}
                iconOnly
                tone="ghost"
                size={control.sm}
              />
            </View>
            <DetailMetaRow
              label={uiText("requirementRepository")}
              value={
                repository()
                  ? `${repository()!.name} (${repository()!.path})`
                  : props.evidence.repositoryId
              }
              mono
            />
            <DetailMetaRow
              label={uiText("requirementEvidenceCheckId")}
              value={props.evidence.checkId}
              mono
            />
            <DetailMetaRow
              label={uiText("runnerKindLabel")}
              value={
                props.evidence.runKind === "runner_delivery"
                  ? `${uiText("runnerKindDelivery")} (runner_delivery)`
                  : `${uiText("runnerKindCodex")} (eta_run)`
              }
              mono
            />
            <DetailMetaRow
              label={uiText("requirementEvidenceRunId")}
              value={props.evidence.runId}
              mono
            />
            <View style={{ ...row, alignItems: "center", gap: space[8] }}>
              <Label
                variant="caption"
                tone="muted"
                style={{ width: metaLabelWidth, flexShrink: 0 }}
              >
                {uiText("requirementEvidenceTaskLabel")}
              </Label>
              <View style={{ ...row, flex: 1, minWidth: 0, gap: space[8] }}>
                <Label variant="caption" lines={1} style={{ flex: 1 }}>
                  {taskLink()
                    ? `#${taskLink()!.taskNumber} ${taskLink()!.title}`
                    : props.evidence.taskId}
                </Label>
                <Button
                  label={uiText("requirementOpenTask")}
                  end="right"
                  tone="plain"
                  size={control.sm}
                  onPress={() => {
                    props.onClose();
                    props.onOpenTask(props.evidence.taskId);
                  }}
                />
              </View>
            </View>
            <DetailMetaRow
              label={uiText("requirementEvidenceSourceLabel")}
              value={props.evidence.source}
              mono
            />
            <DetailMetaRow
              label={uiText("requirementUpdatedLabel")}
              value={formatRequirementDate(
                props.evidence.createdAt,
                formatLocale(),
              )}
            />
          </View>

          <View style={{ gap: space[4] }}>
            <Label variant="caption" tone="muted">
              {uiText("requirementEvidenceSummaryLabel")}
            </Label>
            <View
              style={{
                padding: space[12],
                borderWidth: 1,
                borderColor: c().border,
                backgroundColor: c().canvas,
              }}
            >
              <Label variant="small">{props.evidence.summary}</Label>
            </View>
          </View>

          <If
            when={
              !props.evidence.revoked && host.can("requirements.revokeEvidence")
            }
          >
            <If
              when={showRevokeForm()}
              else={
                <View style={{ alignItems: "flex-start" }}>
                  <Button
                    label={uiText("requirementEvidenceRevoke")}
                    tone="danger"
                    size={control.sm}
                    onPress={() => showRevokeForm.set(true)}
                  />
                </View>
              }
            >
              <View
                style={{
                  padding: space[12],
                  gap: space[8],
                  borderWidth: 1,
                  borderColor: c().red,
                  backgroundColor: c().redFill,
                }}
              >
                <If when={revokeError()}>
                  {(message) => (
                    <Label variant="caption" tone="red">
                      {message()}
                    </Label>
                  )}
                </If>
                <FormField label={uiText("requirementEvidenceRevokeReason")}>
                  <Field
                    label={uiText("requirementEvidenceRevokeReason")}
                    placeholder={uiText("requirementEvidenceRevokePlaceholder")}
                    value={revokeReason()}
                    onChange={revokeReason.set}
                  />
                </FormField>
                <View
                  style={{ ...row, justifyContent: "flex-end", gap: space[8] }}
                >
                  <Button
                    label={uiText("cancel")}
                    size={control.sm}
                    onPress={() => showRevokeForm.set(false)}
                  />
                  <Button
                    label={uiText("requirementEvidenceRevoke")}
                    tone="danger"
                    size={control.sm}
                    busy={revoking()}
                    disabled={!revokeReason().trim() || revoking()}
                    onPress={() => void submitRevoke()}
                  />
                </View>
              </View>
            </If>
          </If>
        </View>
      </SmoothScroll>
    </Modal>
  );
}

export function DocumentViewerModal(props: {
  requirementId: string;
  document: RequirementDocumentVersion;
  phone: boolean;
  onClose: () => void;
}) {
  const host = useHost();
  const c = colors();
  const loading = signal(true);
  const loadError = signal("");
  const loaded = signal<RequirementResults["getDocument"] | undefined>(
    undefined,
  );

  effect(() => {
    const reqId = props.requirementId;
    const docId = props.document.documentId;
    const version = props.document.version;
    let alive = true;
    loading.set(true);
    loadError.set("");
    loaded.set(undefined);
    void host
      .call<RequirementResults["getDocument"]>("requirements", "getDocument", {
        requirementId: reqId,
        documentId: docId,
        version,
      })
      .then(
        (result) => {
          if (alive) loaded.set(result);
        },
        (problem: unknown) => {
          if (alive) loadError.set(problemText(problem));
        },
      )
      .finally(() => {
        if (alive) loading.set(false);
      });
    cleanup(() => {
      alive = false;
    });
  });

  const isMarkdown = () =>
    props.document.mediaType.includes("markdown") ||
    props.document.title.toLowerCase().endsWith(".md");

  return (
    <Modal
      title={`${props.document.title} · v${props.document.version}`}
      width={dialogWidth.xl}
      height={props.phone ? undefined : docViewerHeight}
      phone={props.phone}
      sheet={props.phone}
      onClose={props.onClose}
    >
      <View
        style={{
          ...row,
          flexWrap: "wrap",
          gap: space[8],
          paddingHorizontal: space[16],
          paddingVertical: space[8],
          borderBottomWidth: 1,
          borderColor: c().border,
          backgroundColor: c().surface,
        }}
      >
        <Badge
          label={uiText(documentKindLabelKey[props.document.kind])}
          variant="outline"
          size="caption"
        />
        <Badge
          label={uiText("requirementRevisionTag", {
            version: props.document.revision,
          })}
          tone="blue"
          variant="outline"
          size="caption"
        />
        <Label variant="caption" tone="muted" mono>
          {props.document.source}
        </Label>
        <If when={props.document.sourceVersion}>
          {(version) => (
            <Label variant="caption" tone="muted">
              {`(${version()})`}
            </Label>
          )}
        </If>
        <If when={props.document.derivedFrom}>
          {(parent) => (
            <Label variant="caption" tone="muted">
              {uiText("requirementDocDerivedFrom", {
                version: parent().version,
              })}
            </Label>
          )}
        </If>
      </View>
      <SmoothScroll style={grow}>
        <View style={{ padding: space[16], gap: space[12] }}>
          <If when={loading()}>
            <Label variant="small" tone="muted">
              {uiText("requirementDocLoading")}
            </Label>
          </If>
          <If when={loading() ? undefined : loadError() || undefined}>
            {(message) => (
              <Callout
                tone="danger"
                icon="warning"
                title={uiText("requirementDocLoadError")}
                description={message()}
              />
            )}
          </If>
          <If when={loaded()}>
            {(result) => (
              <If
                when={result().content.encoding === "utf8"}
                else={
                  <Callout
                    tone="neutral"
                    icon="file"
                    title={uiText("requirementDocBinaryNotice", {
                      mediaType: result().document.mediaType,
                      size: result().document.size,
                      sha: shortSha(result().document.sha256),
                    })}
                  />
                }
              >
                <If
                  when={isMarkdown()}
                  else={
                    <Label variant="small" mono>
                      {result().content.data}
                    </Label>
                  }
                >
                  <Markdown value={result().content.data} />
                </If>
              </If>
            )}
          </If>
        </View>
      </SmoothScroll>
    </Modal>
  );
}

export function AttachDocumentModal(props: {
  detail: RequirementDetail;
  phone: boolean;
  onSaved: () => void;
  onClose: () => void;
}) {
  const host = useHost();
  const c = colors();
  const type = textFaces();
  const title = signal("");
  const kind = signal<RequirementDocumentKind>("source");
  const source = signal("");
  const sourceVersion = signal("");
  const mediaType = signal("text/markdown");
  const content = signal("");
  const busy = signal(false);
  const submitError = signal("");

  const canSave = () =>
    Boolean(
      title().trim() &&
        source().trim() &&
        mediaType().trim() &&
        content().trim() &&
        !busy(),
    );

  async function submit() {
    if (!canSave()) return;
    busy.set(true);
    submitError.set("");
    try {
      const saved = await host.call<RequirementResults["putDocument"]>(
        "requirements",
        "putDocument",
        {
          requirementId: props.detail.id,
          expectedRevision: props.detail.currentRevision,
          title: title().trim(),
          kind: kind(),
          source: source().trim(),
          ...(sourceVersion().trim()
            ? { sourceVersion: sourceVersion().trim() }
            : {}),
          mediaType: mediaType().trim(),
          content: { encoding: "utf8", data: content() },
        },
      );
      showToast({
        title: uiText("requirementDocumentSavedToast", {
          version: saved.version,
        }),
      });
      props.onSaved();
    } catch (problem) {
      submitError.set(problemText(problem));
    } finally {
      busy.set(false);
    }
  }

  return (
    <Modal
      title={uiText("requirementAddDocument")}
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
          <FormField label={uiText("requirementDocKindLabel")}>
            <Segmented
              options={REQUIREMENT_DOCUMENT_KINDS.map((entry) => ({
                value: entry,
                label: uiText(documentKindLabelKey[entry]),
              }))}
              value={kind()}
              onChange={kind.set}
            />
          </FormField>
          <FormField label={uiText("requirementDocTitleLabel")}>
            <Field
              label={uiText("requirementDocTitleLabel")}
              value={title()}
              onChange={title.set}
            />
          </FormField>
          <FormField label={uiText("requirementDocSourceLabel")}>
            <Field
              label={uiText("requirementDocSourceLabel")}
              placeholder={uiText("requirementDocSourcePlaceholder")}
              value={source()}
              onChange={source.set}
            />
          </FormField>
          <View style={{ ...row, gap: space[8] }}>
            <View style={{ flex: 1 }}>
              <FormField label={uiText("requirementDocSourceVersionLabel")}>
                <Field
                  label={uiText("requirementDocSourceVersionLabel")}
                  value={sourceVersion()}
                  onChange={sourceVersion.set}
                />
              </FormField>
            </View>
            <View style={{ flex: 1 }}>
              <FormField label={uiText("requirementDocMediaTypeLabel")}>
                <Field
                  label={uiText("requirementDocMediaTypeLabel")}
                  value={mediaType()}
                  onChange={mediaType.set}
                />
              </FormField>
            </View>
          </View>
          <FormField label={uiText("requirementDocContentLabel")}>
            <Field
              label={uiText("requirementDocContentLabel")}
              value={content()}
              onChange={content.set}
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

export function LinkTaskModal(props: {
  detail: RequirementDetail;
  criterionId?: string;
  phone: boolean;
  onLinked: (detail: RequirementDetail) => void;
  onClose: () => void;
}) {
  const host = useHost();
  const c = colors();
  const busy = signal(false);
  const submitError = signal("");

  const linkedTaskIds = () =>
    new Set(props.detail.tasks.map((entry) => entry.taskId));
  const criterion = () =>
    props.criterionId
      ? props.detail.items.find((item) => item.id === props.criterionId)
      : undefined;
  const repoIds = () =>
    new Set(props.detail.repositories.map((repo) => repo.id));

  /** For linking to a criterion, offer tasks already linked to the requirement plus eligible board tasks. */
  const candidates = () => {
    const existingLinks = props.detail.tasks;
    const bound = new Set(criterion()?.taskIds ?? []);
    const fromRequirement = props.criterionId
      ? existingLinks
          .filter((entry) => !bound.has(entry.taskId))
          .map((entry) => ({
            id: entry.taskId,
            number: entry.taskNumber,
            title: entry.title,
            alreadyOnRequirement: true,
          }))
      : [];
    const fromBoard = host
      .tasks()
      .filter((task) => {
        if (task.archivedAt || linkedTaskIds().has(task.id)) return false;
        const convProject = task.conversationId
          ? host.conversation(task.conversationId)?.projectId
          : undefined;
        return !convProject || repoIds().has(convProject);
      })
      .map((task) => ({
        id: task.id,
        number: task.number,
        title: task.title,
        alreadyOnRequirement: false,
      }));
    return [...fromRequirement, ...fromBoard];
  };

  async function link(taskId: string, alreadyOnRequirement: boolean) {
    if (busy()) return;
    busy.set(true);
    submitError.set("");
    try {
      let updated: RequirementDetail;
      if (props.criterionId) {
        if (!alreadyOnRequirement) {
          await host.call<RequirementResults["linkTask"]>(
            "requirements",
            "linkTask",
            {
              requirementId: props.detail.id,
              expectedRevision: props.detail.currentRevision,
              taskId,
            },
          );
        }
        updated = await host.call<RequirementResults["linkCriterion"]>(
          "requirements",
          "linkCriterion",
          {
            requirementId: props.detail.id,
            expectedRevision: props.detail.currentRevision,
            acceptanceId: props.criterionId,
            taskId,
          },
        );
      } else {
        updated = await host.call<RequirementResults["linkTask"]>(
          "requirements",
          "linkTask",
          {
            requirementId: props.detail.id,
            expectedRevision: props.detail.currentRevision,
            taskId,
          },
        );
      }
      showToast({ title: uiText("requirementTaskLinkedToast") });
      props.onLinked(updated);
    } catch (problem) {
      submitError.set(problemText(problem));
    } finally {
      busy.set(false);
    }
  }

  return (
    <Modal
      title={
        props.criterionId
          ? uiText("requirementLinkCriterionTask")
          : uiText("requirementLinkTask")
      }
      width={dialogWidth.md}
      phone={props.phone}
      sheet={props.phone}
      onClose={props.onClose}
    >
      <SmoothScroll style={{ maxHeight: modalBodyMaxHeight }}>
        <View style={{ padding: space[16], gap: space[8] }}>
          <If when={criterion()}>
            {(item) => (
              <Label variant="small" tone="muted">
                {item().title}
              </Label>
            )}
          </If>
          <If when={submitError()}>
            {(message) => (
              <Callout tone="danger" icon="warning" title={message()} />
            )}
          </If>
          <If
            when={candidates().length > 0}
            else={
              <Callout
                tone="neutral"
                icon="info"
                title={uiText("requirementNoEligibleTasks")}
              />
            }
          >
            <Each of={candidates()} key={(entry) => entry.id}>
              {(entry) => (
                <View
                  role="button"
                  accessibilityLabel={`#${entry().number} ${entry().title}`}
                  onPress={() =>
                    void link(entry().id, entry().alreadyOnRequirement)
                  }
                  hoverStyle={{ backgroundColor: c().selected }}
                  focusVisibleStyle={focusRing(c(), "inset")}
                  style={{
                    ...row,
                    gap: space[8],
                    padding: space[12],
                    borderWidth: 1,
                    borderColor: c().border,
                    backgroundColor: c().surface,
                    cursor: busy() ? "default" : "pointer",
                  }}
                >
                  <Label variant="caption" tone="muted" mono>
                    {`#${entry().number}`}
                  </Label>
                  <Label variant="small" lines={1} style={{ flex: 1 }}>
                    {entry().title}
                  </Label>
                  <Icon name="plus" size={icon.sm} tone="muted" />
                </View>
              )}
            </Each>
          </If>
        </View>
      </SmoothScroll>
    </Modal>
  );
}

export function AddRepositoryModal(props: {
  detail: RequirementDetail;
  phone: boolean;
  onAdded: () => void;
  onClose: () => void;
}) {
  const host = useHost();
  const c = colors();
  const busy = signal(false);
  const submitError = signal("");

  const linkedIds = () =>
    new Set(props.detail.repositories.map((repo) => repo.id));
  const available = () =>
    host.workspaceProjects().filter((project) => !linkedIds().has(project.id));

  async function add(repositoryId: string) {
    if (busy()) return;
    busy.set(true);
    submitError.set("");
    try {
      await host.call<RequirementResults["addRepository"]>(
        "requirements",
        "addRepository",
        {
          projectId: props.detail.projectId,
          repositoryId,
        },
      );
      showToast({ title: uiText("requirementRepositoryAddedToast") });
      props.onAdded();
    } catch (problem) {
      submitError.set(problemText(problem));
    } finally {
      busy.set(false);
    }
  }

  return (
    <Modal
      title={uiText("requirementAddRepository")}
      width={dialogWidth.md}
      phone={props.phone}
      sheet={props.phone}
      onClose={props.onClose}
    >
      <SmoothScroll style={{ maxHeight: modalBodyMaxHeight }}>
        <View style={{ padding: space[16], gap: space[8] }}>
          <If when={submitError()}>
            {(message) => (
              <Callout tone="danger" icon="warning" title={message()} />
            )}
          </If>
          <If
            when={available().length > 0}
            else={
              <Callout
                tone="neutral"
                icon="folder"
                title={uiText("requirementAllRepositoriesLinked")}
              />
            }
          >
            <Each of={available()} key={(project) => project.id}>
              {(project) => (
                <View
                  role="button"
                  accessibilityLabel={project().name}
                  onPress={() => void add(project().id)}
                  hoverStyle={{ backgroundColor: c().selected }}
                  focusVisibleStyle={focusRing(c(), "inset")}
                  style={{
                    ...row,
                    gap: space[8],
                    padding: space[12],
                    borderWidth: 1,
                    borderColor: c().border,
                    backgroundColor: c().surface,
                    cursor: busy() ? "default" : "pointer",
                  }}
                >
                  <Icon name="folder" size={icon.sm} tone="muted" />
                  <View style={{ flex: 1, minWidth: 0, gap: space[2] }}>
                    <Label variant="small" weight={weight.strong} lines={1}>
                      {project().name}
                    </Label>
                    <Label variant="caption" tone="muted" mono lines={1}>
                      {project().display}
                    </Label>
                  </View>
                  <Icon name="plus" size={icon.sm} tone="muted" />
                </View>
              )}
            </Each>
          </If>
        </View>
      </SmoothScroll>
    </Modal>
  );
}

export function SetCandidateModal(props: {
  detail: RequirementDetail;
  phone: boolean;
  onUpdated: (detail: RequirementDetail) => void;
  onClose: () => void;
}) {
  const host = useHost();
  const repoId = signal(props.detail.repositories[0]?.id ?? "");
  const commitSha = signal("");
  const busy = signal(false);
  const submitError = signal("");

  const activeRepo = () =>
    props.detail.repositories.find((entry) => entry.id === repoId()) ??
    props.detail.repositories[0];

  const canSave = () =>
    Boolean(activeRepo() && commitSha().trim().length >= 40 && !busy());

  async function submit() {
    const repo = activeRepo();
    if (!repo || !canSave()) return;
    busy.set(true);
    submitError.set("");
    try {
      const updated = await host.call<RequirementResults["setCandidate"]>(
        "requirements",
        "setCandidate",
        {
          requirementId: props.detail.id,
          expectedRevision: props.detail.currentRevision,
          repositoryId: repo.id,
          commitSha: commitSha().trim(),
        },
      );
      showToast({ title: uiText("requirementCandidateSetToast") });
      props.onUpdated(updated);
    } catch (problem) {
      submitError.set(problemText(problem));
    } finally {
      busy.set(false);
    }
  }

  return (
    <Modal
      title={uiText("requirementSetCandidate")}
      width={dialogWidth.md}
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
        <FormField label={uiText("requirementRepository")}>
          <ActionMenu
            label={uiText("requirementRepository")}
            value={activeRepo()?.name ?? uiText("none")}
            truncateValue
            triggerStyle={{ width: "100%", height: control.lg }}
          >
            <Each of={props.detail.repositories} key={(repo) => repo.id}>
              {(repo) => (
                <ActionItem
                  label={repo().name}
                  detail={repo().path}
                  checked={activeRepo()?.id === repo().id}
                  onSelect={() => repoId.set(repo().id)}
                />
              )}
            </Each>
          </ActionMenu>
        </FormField>
        <FormField label={uiText("requirementCommitSha")}>
          <Field
            label={uiText("requirementCommitSha")}
            placeholder={uiText("requirementCommitShaPlaceholder")}
            value={commitSha()}
            onChange={commitSha.set}
            onSubmit={() => void submit()}
          />
        </FormField>
        <View style={{ ...row, justifyContent: "flex-end", gap: space[8] }}>
          <Button label={uiText("cancel")} onPress={props.onClose} />
          <Button
            label={uiText("save")}
            tone="primary"
            busy={busy()}
            disabled={!canSave()}
            onPress={() => void submit()}
          />
        </View>
      </View>
    </Modal>
  );
}

export function RecordEvidenceModal(props: {
  detail: RequirementDetail;
  phone: boolean;
  onRecorded: () => void;
  onClose: () => void;
}) {
  const host = useHost();
  const c = colors();
  const criteriaWithTasks = () =>
    props.detail.items.filter((item) => item.taskIds.length > 0);
  const acceptanceId = signal(criteriaWithTasks()[0]?.id ?? "");
  const activeCriterion = () =>
    criteriaWithTasks().find((item) => item.id === acceptanceId()) ??
    criteriaWithTasks()[0];
  const taskId = signal(activeCriterion()?.taskIds[0] ?? "");
  const effectiveTaskId = () => {
    const criterion = activeCriterion();
    if (!criterion) return "";
    if (taskId() && criterion.taskIds.includes(taskId())) return taskId();
    return criterion.taskIds[0] ?? "";
  };
  const activeTaskLink = () =>
    props.detail.tasks.find((item) => item.taskId === effectiveTaskId());

  follow(() => (effectiveTaskId() ? `tasks.${effectiveTaskId()}` : undefined));
  const taskDetail = () =>
    effectiveTaskId()
      ? host.section<BoardTaskDetail>(`tasks.${effectiveTaskId()}`, "task")
      : undefined;
  const completedRuns = () =>
    (taskDetail()?.runs ?? [])
      .filter(
        (run) =>
          run.agentId === null &&
          (run.status === "completed" || run.status === "failed"),
      )
      .reverse();

  const candidateForRepo = () => {
    const repoId = activeTaskLink()?.repositoryId;
    if (!repoId) return undefined;
    return activeCandidatesByRepo(props.detail.candidates).get(repoId);
  };

  const runKind = signal<RequirementRunKind>("eta_run");
  const runId = signal("");
  const commitSha = signal("");
  const checkId = signal("");
  const kind = signal<RequirementEvidenceKind>("test");
  const verdict = signal<RequirementEvidenceVerdict>("passed");
  const summary = signal("");
  const source = signal("manual:workbench");
  const capturingDelivery = signal(false);
  const busy = signal(false);
  const submitError = signal("");

  effect(() => {
    const candidate = candidateForRepo();
    if (candidate && !commitSha()) commitSha.set(candidate.commitSha);
  });
  effect(() => {
    if (runKind() !== "eta_run") return;
    const runs = completedRuns();
    const candidate = candidateForRepo();
    if (!runId() && runs.length) {
      const matching =
        runs.find((entry) => entry.commitSha === candidate?.commitSha) ??
        runs[0]!;
      runId.set(matching.id);
      if (matching.commitSha && !commitSha()) commitSha.set(matching.commitSha);
    }
  });

  async function captureRunnerDelivery() {
    const link = activeTaskLink();
    if (!link || capturingDelivery()) return;
    capturingDelivery.set(true);
    submitError.set("");
    try {
      const delivery = await host.call<RunnerDelivery>(
        "runner",
        "captureDelivery",
        {
          taskId: link.taskId,
          repositoryId: link.repositoryId,
        },
      );
      runKind.set("runner_delivery");
      runId.set(delivery.id);
      commitSha.set(delivery.commitSha);
      if (source() === "manual:workbench") source.set("runner:delivery");
      showToast({
        title: uiText("runnerCaptureSuccessToast", {
          id: shortSha(delivery.id),
        }),
      });
    } catch (problem) {
      submitError.set(problemText(problem));
    } finally {
      capturingDelivery.set(false);
    }
  }

  const canSave = () =>
    Boolean(
      activeCriterion() &&
        activeTaskLink() &&
        runId().trim() &&
        commitSha().trim() &&
        checkId().trim() &&
        summary().trim() &&
        source().trim() &&
        !busy(),
    );

  async function submit() {
    const criterion = activeCriterion();
    const link = activeTaskLink();
    if (!criterion || !link || !canSave()) return;
    busy.set(true);
    submitError.set("");
    try {
      await host.call<RequirementResults["recordEvidence"]>(
        "requirements",
        "recordEvidence",
        {
          requirementId: props.detail.id,
          expectedRevision: props.detail.currentRevision,
          acceptanceId: criterion.id,
          taskId: link.taskId,
          runId: runId().trim(),
          runKind: runKind(),
          repositoryId: link.repositoryId,
          commitSha: commitSha().trim(),
          checkId: checkId().trim(),
          kind: kind(),
          verdict: verdict(),
          summary: summary().trim(),
          source: source().trim(),
        },
      );
      showToast({ title: uiText("requirementEvidenceRecordedToast") });
      props.onRecorded();
    } catch (problem) {
      submitError.set(problemText(problem));
    } finally {
      busy.set(false);
    }
  }

  return (
    <Modal
      title={uiText("requirementRecordEvidence")}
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
          <If
            when={criteriaWithTasks().length > 0}
            else={
              <Callout
                tone="warning"
                icon="info"
                title={uiText("requirementEvidenceNeedTaskAndCandidate")}
              />
            }
          >
            <FormField label={uiText("requirementEvidenceCriterionLabel")}>
              <ActionMenu
                label={uiText("requirementPickCriterion")}
                value={activeCriterion()?.title ?? uiText("none")}
                truncateValue
                triggerStyle={{ width: "100%", height: control.lg }}
              >
                <Each of={criteriaWithTasks()} key={(item) => item.id}>
                  {(item) => (
                    <ActionItem
                      label={item().title}
                      checked={activeCriterion()?.id === item().id}
                      onSelect={() => {
                        acceptanceId.set(item().id);
                        taskId.set(item().taskIds[0] ?? "");
                        runId.set("");
                      }}
                    />
                  )}
                </Each>
              </ActionMenu>
            </FormField>

            <FormField label={uiText("requirementEvidenceTaskLabel")}>
              <ActionMenu
                label={uiText("requirementPickTask")}
                value={
                  activeTaskLink()
                    ? `#${activeTaskLink()!.taskNumber} ${activeTaskLink()!.title}`
                    : uiText("none")
                }
                truncateValue
                triggerStyle={{ width: "100%", height: control.lg }}
              >
                <Each of={activeCriterion()?.taskIds ?? []} key={(id) => id}>
                  {(id) => {
                    const entry = () =>
                      props.detail.tasks.find((t) => t.taskId === id());
                    return (
                      <ActionItem
                        label={
                          entry()
                            ? `#${entry()!.taskNumber} ${entry()!.title}`
                            : id()
                        }
                        checked={effectiveTaskId() === id()}
                        onSelect={() => {
                          taskId.set(id());
                          runId.set("");
                        }}
                      />
                    );
                  }}
                </Each>
              </ActionMenu>
            </FormField>

            <FormField
              label={uiText("runnerKindLabel")}
              hint={
                runKind() === "runner_delivery"
                  ? uiText("runnerDeliveryEvidenceHint")
                  : uiText("runnerEtaRunEvidenceHint")
              }
            >
              <View style={{ ...row, flexWrap: "wrap", gap: space[8] }}>
                <Segmented
                  options={REQUIREMENT_RUN_KINDS.map((entry) => ({
                    value: entry,
                    label:
                      entry === "runner_delivery"
                        ? uiText("runnerKindDelivery")
                        : uiText("runnerKindCodex"),
                  }))}
                  value={runKind()}
                  onChange={(next) => {
                    runKind.set(next);
                    runId.set("");
                  }}
                />
                <If
                  when={
                    runKind() === "runner_delivery" &&
                    host.can("runner.captureDelivery") &&
                    Boolean(activeTaskLink())
                  }
                >
                  <Button
                    label={uiText("runnerCaptureFromMission")}
                    icon="check"
                    tone="plain"
                    size={control.sm}
                    busy={capturingDelivery()}
                    onPress={() => void captureRunnerDelivery()}
                  />
                </If>
              </View>
            </FormField>

            <FormField
              label={
                runKind() === "runner_delivery"
                  ? uiText("runnerDeliveryIdLabel")
                  : uiText("requirementEvidenceRunId")
              }
            >
              <If when={runKind() === "eta_run" && completedRuns().length > 0}>
                <ActionMenu
                  label={uiText("requirementPickRun")}
                  value={
                    runId() ? shortSha(runId()) : uiText("requirementPickRun")
                  }
                  truncateValue
                  triggerStyle={{
                    width: "100%",
                    height: control.lg,
                    marginBottom: space[4],
                  }}
                >
                  <Each of={completedRuns()} key={(run) => run.id}>
                    {(run) => (
                      <ActionItem
                        label={`${shortSha(run().id)} · ${run().status}`}
                        detail={
                          run().commitSha
                            ? shortSha(run().commitSha!)
                            : undefined
                        }
                        checked={runId() === run().id}
                        onSelect={() => {
                          runId.set(run().id);
                          if (run().commitSha) commitSha.set(run().commitSha!);
                        }}
                      />
                    )}
                  </Each>
                </ActionMenu>
              </If>
              <Field
                label={
                  runKind() === "runner_delivery"
                    ? uiText("runnerDeliveryIdLabel")
                    : uiText("requirementEvidenceRunId")
                }
                placeholder={uiText("requirementEvidenceRunIdPlaceholder")}
                value={runId()}
                onChange={runId.set}
              />
            </FormField>

            <FormField
              label={uiText("requirementCommitSha")}
              hint={
                candidateForRepo()
                  ? `${uiText("requirementCurrentCandidate")}: ${shortSha(candidateForRepo()!.commitSha)}`
                  : uiText("requirementNoCandidates")
              }
            >
              <Field
                label={uiText("requirementCommitSha")}
                placeholder={uiText("requirementCommitShaPlaceholder")}
                value={commitSha()}
                onChange={commitSha.set}
              />
            </FormField>

            <View style={{ ...row, gap: space[12], flexWrap: "wrap" }}>
              <FormField label={uiText("requirementEvidenceKindLabel")}>
                <Segmented
                  options={REQUIREMENT_EVIDENCE_KINDS.map((entry) => ({
                    value: entry,
                    label: uiText(evidenceKindLabelKey[entry]),
                  }))}
                  value={kind()}
                  onChange={kind.set}
                />
              </FormField>
              <FormField label={uiText("requirementEvidenceVerdictLabel")}>
                <Segmented
                  options={[
                    {
                      value: "passed" as const,
                      label: uiText("requirementEvidencePassed"),
                    },
                    {
                      value: "failed" as const,
                      label: uiText("requirementEvidenceFailed"),
                    },
                  ]}
                  value={verdict()}
                  onChange={verdict.set}
                />
              </FormField>
            </View>

            <View style={{ ...row, gap: space[8] }}>
              <View style={{ flex: 1 }}>
                <FormField label={uiText("requirementEvidenceCheckId")}>
                  <Field
                    label={uiText("requirementEvidenceCheckId")}
                    placeholder={uiText(
                      "requirementEvidenceCheckIdPlaceholder",
                    )}
                    value={checkId()}
                    onChange={checkId.set}
                  />
                </FormField>
              </View>
              <View style={{ flex: 1 }}>
                <FormField label={uiText("requirementEvidenceSourceLabel")}>
                  <Field
                    label={uiText("requirementEvidenceSourceLabel")}
                    placeholder={uiText("requirementEvidenceSourcePlaceholder")}
                    value={source()}
                    onChange={source.set}
                  />
                </FormField>
              </View>
            </View>

            <FormField label={uiText("requirementEvidenceSummaryLabel")}>
              <Field
                label={uiText("requirementEvidenceSummaryLabel")}
                placeholder={uiText("requirementEvidenceSummaryPlaceholder")}
                value={summary()}
                onChange={summary.set}
              />
            </FormField>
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
          label={uiText("requirementRecordEvidence")}
          tone="primary"
          busy={busy()}
          disabled={!canSave()}
          onPress={() => void submit()}
        />
      </View>
    </Modal>
  );
}

export function AcceptDeliveryModal(props: {
  detail: RequirementDetail;
  phone: boolean;
  onAccepted: () => void;
  onClose: () => void;
}) {
  const host = useHost();
  const note = signal("");
  const busy = signal(false);
  const submitError = signal("");

  const activeCandidates = () => [
    ...activeCandidatesByRepo(props.detail.candidates).values(),
  ];

  async function submit() {
    if (!note().trim() || busy()) return;
    busy.set(true);
    submitError.set("");
    try {
      await host.call<RequirementResults["accept"]>("requirements", "accept", {
        requirementId: props.detail.id,
        expectedRevision: props.detail.currentRevision,
        note: note().trim(),
      });
      showToast({
        title: uiText("requirementAcceptedToast", {
          number: props.detail.number,
          version: props.detail.currentRevision,
        }),
      });
      props.onAccepted();
    } catch (problem) {
      submitError.set(problemText(problem));
    } finally {
      busy.set(false);
    }
  }

  return (
    <Modal
      title={`${uiText("requirementAcceptDelivery")} · ${uiText("requirementNumberTitle", { number: props.detail.number })}`}
      width={dialogWidth.md}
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
        <Callout
          tone="success"
          icon="check"
          title={`${uiText("requirementRevisionLabel", { version: props.detail.currentRevision })} · ${uiText("requirementAcceptanceProgress", props.detail.acceptance)}`}
          description={activeCandidates()
            .map((entry) => shortSha(entry.commitSha))
            .join(", ")}
        />
        <FormField label={uiText("requirementAcceptNote")}>
          <Field
            label={uiText("requirementAcceptNote")}
            placeholder={uiText("requirementAcceptNotePlaceholder")}
            value={note()}
            onChange={note.set}
            onSubmit={() => void submit()}
          />
        </FormField>
        <View style={{ ...row, justifyContent: "flex-end", gap: space[8] }}>
          <Button label={uiText("cancel")} onPress={props.onClose} />
          <Button
            label={uiText("requirementAcceptDelivery")}
            tone="primary"
            busy={busy()}
            disabled={!note().trim() || busy()}
            onPress={() => void submit()}
          />
        </View>
      </View>
    </Modal>
  );
}

function DetailMetaRow(props: {
  label: string;
  value: string;
  mono?: boolean;
}) {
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
