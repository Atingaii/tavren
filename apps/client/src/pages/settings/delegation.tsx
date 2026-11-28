import type { ProjectPolicy } from "../../services/workbench-types";
import { cleanup, effect, signal, View } from "nsh";
import {
  ActionItem,
  ActionMenu,
  Button,
  colors,
  grow,
  Label,
  row,
  SmoothScroll,
} from "../../components";
import { EmptyState } from "../../components/empty-state";
import { showToast } from "../../components/toast";
import { ToggleSwitch } from "../../components/toggle-switch";
import { control, space, weight } from "../../components/tokens";
import { formatLocale, uiText } from "../../i18n";
import { useHost } from "../../services/host";
import { problemText } from "../../services/problem-text";
import { isPolicyConflictError } from "../../services/workbench-types";
import { Badge, Callout } from "../../ui";
import { emptyStyle } from "./section";

function formatPolicyTime(at: number): string {
  return new Date(at).toLocaleString(formatLocale(), {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function DelegationSettings(props: {
  phone?: boolean;
  initialProjectId?: string;
}) {
  const host = useHost();
  const c = colors();
  const supported = () =>
    !host.state().ops.length || host.can("workbenchPolicy.get");
  const canSavePolicy = () => host.can("workbenchPolicy.save");

  const projects = () => host.workspaceProjects();
  const pickedProjectId = signal(props.initialProjectId ?? "");
  const activeProjectId = () => {
    const chosen = pickedProjectId();
    const list = projects();
    if (chosen && list.some((item) => item.id === chosen)) return chosen;
    return list[0]?.id ?? "";
  };
  const activeProject = () =>
    projects().find((item) => item.id === activeProjectId());

  const serverPolicy = signal<ProjectPolicy | undefined>(undefined);
  const runnerDelegation = signal(false);
  const autoAccept = signal(false);
  const inboundReview = signal(false);
  const loading = signal(false);
  const loadError = signal("");
  const saving = signal(false);
  const saveError = signal("");
  const versionConflict = signal(false);
  const reloadTick = signal(0);

  function reload() {
    versionConflict.set(false);
    saveError.set("");
    reloadTick.update((count) => count + 1);
  }

  effect(() => {
    const projectId = activeProjectId();
    reloadTick();
    if (!supported() || !projectId) {
      serverPolicy.set(undefined);
      loading.set(false);
      loadError.set("");
      return;
    }
    let alive = true;
    loading.set(true);
    loadError.set("");
    saveError.set("");
    versionConflict.set(false);
    void host.call<ProjectPolicy>("workbenchPolicy", "get", { projectId }).then(
      (policy) => {
        if (!alive) return;
        serverPolicy.set(policy);
        runnerDelegation.set(policy.runnerDelegation);
        autoAccept.set(policy.autoAccept);
        inboundReview.set(policy.inboundReview);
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

  const dirty = () => {
    const current = serverPolicy();
    if (!current) return false;
    return (
      runnerDelegation() !== current.runnerDelegation ||
      autoAccept() !== current.autoAccept ||
      inboundReview() !== current.inboundReview
    );
  };

  async function save() {
    const current = serverPolicy();
    const projectId = activeProjectId();
    if (!current || !projectId || saving() || !canSavePolicy()) return;
    saving.set(true);
    saveError.set("");
    versionConflict.set(false);
    try {
      const updated = await host.call<ProjectPolicy>(
        "workbenchPolicy",
        "save",
        {
          projectId,
          expectedVersion: current.version,
          runnerDelegation: runnerDelegation(),
          autoAccept: autoAccept(),
          inboundReview: inboundReview(),
        },
      );
      serverPolicy.set(updated);
      runnerDelegation.set(updated.runnerDelegation);
      autoAccept.set(updated.autoAccept);
      inboundReview.set(updated.inboundReview);
      showToast({
        title: uiText("delegationSavedToast", { version: updated.version }),
      });
    } catch (problem) {
      if (isPolicyConflictError(problem)) {
        versionConflict.set(true);
      } else {
        saveError.set(problemText(problem));
      }
    } finally {
      saving.set(false);
    }
  }

  return (
    <View style={grow}>
      <If
        when={supported()}
        else={
          <EmptyState
            size="page"
            width="narrow"
            style={emptyStyle}
            status={host.state().ops.length ? "error" : "loading"}
            loading={uiText("loadingEllipsis")}
            error={{
              art: "lock",
              tone: "quiet",
              title: uiText("delegationUnavailableTitle"),
              description: uiText("delegationUnavailableDescription"),
            }}
            empty={{ title: uiText("delegationUnavailableTitle") }}
          />
        }
      >
        <If
          when={activeProjectId()}
          else={
            <EmptyState
              size="page"
              width="narrow"
              style={emptyStyle}
              status="empty"
              loading={null}
              error={null}
              empty={{
                art: "lock",
                title: uiText("delegationNoProjectTitle"),
                description: uiText("delegationNoProjectDescription"),
              }}
            />
          }
        >
          <SmoothScroll style={grow} scrollbar={false}>
            <View
              style={{
                paddingHorizontal: space[16],
                paddingVertical: space[12],
                gap: space[12],
                borderBottomWidth: 1,
                borderColor: c().border,
                backgroundColor: c().surface,
              }}
            >
              <View style={{ ...row, flexWrap: "wrap", gap: space[8] }}>
                <View style={{ flex: 1, minWidth: 0 }}>
                  <ActionMenu
                    label={uiText("knowledgeProjectSelector")}
                    value={
                      activeProject()?.name ??
                      uiText("knowledgeProjectSelector")
                    }
                    truncateValue
                    triggerStyle={{ width: "100%", height: control.md }}
                  >
                    <Each of={projects()} key={(project) => project.id}>
                      {(project) => (
                        <ActionItem
                          label={project().name}
                          detail={project().display}
                          checked={activeProjectId() === project().id}
                          onSelect={() => pickedProjectId.set(project().id)}
                        />
                      )}
                    </Each>
                  </ActionMenu>
                </View>
                <Button
                  label={uiText("knowledgeRefresh")}
                  icon="refresh"
                  iconOnly
                  tone="plain"
                  size={control.md}
                  disabled={loading()}
                  onPress={reload}
                />
              </View>
              <If when={serverPolicy()}>
                {(policy) => (
                  <View style={{ ...row, flexWrap: "wrap", gap: space[8] }}>
                    <Badge
                      label={
                        policy().version === 0
                          ? uiText("delegationDefaultVersion")
                          : uiText("delegationVersionBadge", {
                              version: policy().version,
                            })
                      }
                      tone={policy().version > 0 ? "blue" : "neutral"}
                      size="caption"
                    />
                    <If when={policy().createdAt !== null}>
                      <Label variant="caption" tone="muted">
                        {uiText("delegationUpdatedAt", {
                          time: formatPolicyTime(policy().createdAt!),
                        })}
                      </Label>
                    </If>
                    <If when={dirty()}>
                      <Badge
                        label={uiText("delegationUnsavedHint")}
                        tone="warning"
                        size="caption"
                      />
                    </If>
                  </View>
                )}
              </If>
              <If when={activeProject()?.display}>
                {(path) => (
                  <Label variant="caption" tone="muted" mono lines={1}>
                    {path()}
                  </Label>
                )}
              </If>
            </View>

            <If when={loadError()}>
              {(message) => (
                <View style={{ padding: space[16] }}>
                  <Callout
                    tone="danger"
                    icon="warning"
                    title={uiText("delegationLoadFailed")}
                    description={message()}
                    actions={
                      <Button
                        label={uiText("retry")}
                        size={control.sm}
                        onPress={reload}
                      />
                    }
                  />
                </View>
              )}
            </If>

            <If when={versionConflict()}>
              <View style={{ padding: space[16], paddingBottom: 0 }}>
                <Callout
                  tone="warning"
                  icon="warning"
                  title={uiText("delegationConflictTitle")}
                  description={uiText("delegationConflictDescription")}
                  actions={
                    <Button
                      label={uiText("delegationReloadLatest")}
                      icon="refresh"
                      tone="primary"
                      size={control.sm}
                      onPress={reload}
                    />
                  }
                />
              </View>
            </If>

            <If when={saveError()}>
              {(message) => (
                <View style={{ padding: space[16], paddingBottom: 0 }}>
                  <Callout tone="danger" icon="warning" title={message()} />
                </View>
              )}
            </If>

            <If
              when={!loading() || Boolean(serverPolicy())}
              else={
                <View style={{ padding: space[16] }}>
                  <Label variant="small" tone="muted">
                    {uiText("loadingEllipsis")}
                  </Label>
                </View>
              }
            >
              <If when={serverPolicy()}>
                <PolicyToggleRow
                  title={uiText("delegationRunnerTitle")}
                  hint={uiText("delegationRunnerHint")}
                  checked={runnerDelegation()}
                  disabled={saving() || !canSavePolicy()}
                  onChange={runnerDelegation.set}
                />
                <PolicyToggleRow
                  title={uiText("delegationAutoAcceptTitle")}
                  hint={uiText("delegationAutoAcceptHint")}
                  checked={autoAccept()}
                  disabled={saving() || !canSavePolicy()}
                  onChange={autoAccept.set}
                />
                <PolicyToggleRow
                  title={uiText("delegationInboundReviewTitle")}
                  hint={uiText("delegationInboundReviewHint")}
                  checked={inboundReview()}
                  disabled={saving() || !canSavePolicy()}
                  onChange={inboundReview.set}
                />
                <View
                  style={{
                    ...row,
                    justifyContent: "flex-end",
                    gap: space[8],
                    padding: space[16],
                  }}
                >
                  <If when={dirty()}>
                    <Button
                      label={uiText("cancel")}
                      tone="ghost"
                      size={control.md}
                      disabled={saving()}
                      onPress={() => {
                        const current = serverPolicy();
                        if (!current) return;
                        runnerDelegation.set(current.runnerDelegation);
                        autoAccept.set(current.autoAccept);
                        inboundReview.set(current.inboundReview);
                        versionConflict.set(false);
                        saveError.set("");
                      }}
                    />
                  </If>
                  <Button
                    label={uiText("delegationSave")}
                    tone="primary"
                    size={control.md}
                    busy={saving()}
                    disabled={!dirty() || saving() || !canSavePolicy()}
                    onPress={() => void save()}
                  />
                </View>
              </If>
            </If>
          </SmoothScroll>
        </If>
      </If>
    </View>
  );
}

function PolicyToggleRow(props: {
  title: string;
  hint: string;
  checked: boolean;
  disabled: boolean;
  onChange: (checked: boolean) => void;
}) {
  const c = colors();
  return (
    <View
      style={{
        ...row,
        alignItems: "flex-start",
        minHeight: space[40],
        gap: space[16],
        paddingHorizontal: space[16],
        paddingVertical: space[12],
        borderBottomWidth: 1,
        borderColor: c().border,
      }}
    >
      <View style={{ flex: 1, minWidth: 0, gap: space[4] }}>
        <Label weight={weight.strong}>{props.title}</Label>
        <Label variant="small" tone="muted">
          {props.hint}
        </Label>
      </View>
      <ToggleSwitch
        label={props.title}
        checked={props.checked}
        disabled={props.disabled}
        onChange={props.onChange}
      />
    </View>
  );
}
