import type {
  RequirementStatus,
  RequirementSummary,
} from "@eta/client-contracts";
import type { Layout } from "../../components";
import { REQUIREMENT_STATUSES } from "@eta/client-contracts";
import { computed, effect, signal, View } from "nsh";
import {
  ActionItem,
  ActionMenu,
  Button,
  colors,
  fill,
  focusRing,
  grow,
  Header,
  Label,
  ListSkeleton,
  row,
  SmoothScroll,
} from "../../components";
import { EmptyState } from "../../components/empty-state";
import { pushed } from "../../components/motion";
import {
  border,
  control,
  radius,
  shadow,
  sizes,
  space,
  weight,
} from "../../components/tokens";
import { uiText } from "../../i18n";
import { follow, relativeTime, useHost } from "../../services/host";
import { useLoadState } from "../../services/load-status";
import { Badge, MonoChip, SearchField } from "../../ui";
import { RequirementDetailPane } from "./detail";
import { NewRequirementModal } from "./dialogs";
import {
  filterRequirements,
  requirementStatusLabel,
  requirementStatusMeta,
} from "./helpers";

const desktopListWidth = 340;

export function RequirementsWorkspace(props: {
  layout: Layout;
  requirementId: string;
  revision?: number;
  projectId?: string;
  onProjectChange?: (projectId: string) => void;
  onSelect: (id: string, revision?: number) => void;
  onOpenTask: (taskId: string) => void;
}) {
  const host = useHost();
  const c = colors();
  const phone = () => props.layout === "phone";

  const supported = () =>
    !host.state().ops.length ||
    host.can("requirements.list") ||
    Boolean(host.state().targets.requirements);
  follow(() => (supported() ? "requirements" : undefined));

  const load = useLoadState({
    targets: () => ["requirements"],
    op: "requirements.list",
  });

  const query = signal("");
  const statusFilter = signal<RequirementStatus | "">("");
  const localProjectFilter = signal(props.projectId ?? "");
  const projectFilter = () =>
    props.onProjectChange ? (props.projectId ?? "") : localProjectFilter();
  function setProjectFilter(next: string) {
    localProjectFilter.set(next);
    props.onProjectChange?.(next);
  }
  const creating = signal(false);

  const projects = () => host.workspaceProjects();
  const projectName = (projectId: string) =>
    host.projects().find((entry) => entry.id === projectId)?.name ?? "";

  const all = () => host.requirements();
  const filtered = computed(() =>
    filterRequirements(all(), {
      query: query(),
      status: statusFilter(),
      projectId: projectFilter(),
    }),
  );

  // On wide screens, keep selection aligned with visible filtered requirements.
  effect(() => {
    if (phone() || !supported()) return;
    const visible = filtered();
    if (
      props.requirementId &&
      visible.some((item) => item.id === props.requirementId)
    ) {
      return;
    }
    const first = visible[0];
    if (first) props.onSelect(first.id);
    else if (props.requirementId && all().length > 0 && projectFilter()) {
      props.onSelect("");
    }
  });

  const push = pushed();
  let leaving = "";
  function openRequirement(id: string, revision?: number) {
    const was = props.requirementId;
    props.onSelect(id, revision);
    if (!phone() || id === was) return;
    if (id && !was) void push.enter();
    else if (id) push.swap("end");
    else {
      leaving = was;
      void push.leave();
    }
  }

  const hasFilters = () =>
    Boolean(query().trim() || statusFilter() || projectFilter());

  function clearFilters() {
    query.set("");
    statusFilter.set("");
    setProjectFilter("");
  }

  const canCreate = () => supported() && host.can("requirements.create");
  const listHidden = () =>
    phone() && Boolean(props.requirementId) && !push.under();

  return (
    <View style={{ ...grow, backgroundColor: c().canvas }}>
      <If
        when={supported()}
        else={
          <View style={grow}>
            <Header title={uiText("requirementsTitle")} layout={props.layout} />
            <EmptyState
              size="page"
              status="empty"
              loading={null}
              error={null}
              empty={{
                art: "requirements",
                title: uiText("requirementUnavailableTitle"),
                description: uiText("requirementUnavailableDescription"),
              }}
            />
          </View>
        }
      >
        <View style={{ ...row, ...grow, alignItems: "stretch" }}>
          <View
            style={
              phone()
                ? {
                    ...grow,
                    flexDirection: "column",
                    alignItems: "stretch",
                    display: listHidden() ? "none" : "flex",
                  }
                : {
                    flexDirection: "column",
                    alignItems: "stretch",
                    width:
                      props.layout === "desktop"
                        ? desktopListWidth
                        : sizes.tabletList,
                    flexShrink: 0,
                    borderRightWidth: 1,
                    borderColor: c().border,
                    backgroundColor: c().surface,
                  }
            }
          >
            <Header
              title={uiText("requirementsTitle")}
              count={all().length || undefined}
              layout={props.layout}
              inset={space[16]}
              end={space[12]}
            >
              <View style={{ flex: 1 }} />
              <If when={canCreate()}>
                <Button
                  label={uiText("newRequirement")}
                  icon="plus"
                  tone="primary"
                  size={control.sm}
                  onPress={() => creating.set(true)}
                />
              </If>
            </Header>

            <View
              style={{
                padding: space[12],
                gap: space[8],
                borderBottomWidth: 1,
                borderColor: c().border,
                backgroundColor: c().surface,
                flexShrink: 0,
              }}
            >
              <SearchField
                label={uiText("requirementSearchPlaceholder")}
                placeholder={uiText("requirementSearchPlaceholder")}
                value={query()}
                compact
                onChange={query.set}
              />
              <View style={{ ...row, gap: space[8] }}>
                <View style={{ flex: 1, minWidth: 0 }}>
                  <ActionMenu
                    label={uiText("requirementProjectFilter")}
                    value={
                      projectFilter()
                        ? projectName(projectFilter()) ||
                          uiText("requirementAllProjects")
                        : uiText("requirementAllProjects")
                    }
                    truncateValue
                    triggerStyle={{ width: "100%", height: control.sm }}
                  >
                    <ActionItem
                      label={uiText("requirementAllProjects")}
                      checked={!projectFilter()}
                      onSelect={() => setProjectFilter("")}
                    />
                    <Each of={projects()} key={(project) => project.id}>
                      {(project) => (
                        <ActionItem
                          label={project().name}
                          detail={project().display}
                          checked={projectFilter() === project().id}
                          onSelect={() => setProjectFilter(project().id)}
                        />
                      )}
                    </Each>
                  </ActionMenu>
                </View>
                <View style={{ flex: 1, minWidth: 0 }}>
                  <ActionMenu
                    label={uiText("requirementStatusLabel")}
                    value={
                      statusFilter()
                        ? requirementStatusLabel(
                            statusFilter() as RequirementStatus,
                          )
                        : uiText("requirementAllStatuses")
                    }
                    truncateValue
                    triggerStyle={{ width: "100%", height: control.sm }}
                  >
                    <ActionItem
                      label={uiText("requirementAllStatuses")}
                      checked={!statusFilter()}
                      onSelect={() => statusFilter.set("")}
                    />
                    <Each of={REQUIREMENT_STATUSES} key={(status) => status}>
                      {(status) => (
                        <ActionItem
                          label={requirementStatusLabel(status())}
                          checked={statusFilter() === status()}
                          onSelect={() => statusFilter.set(status())}
                        />
                      )}
                    </Each>
                  </ActionMenu>
                </View>
              </View>
            </View>

            <If
              when={filtered().length > 0 && load.status() === "ready"}
              else={
                <EmptyState
                  size="page"
                  width="narrow"
                  status={all().length ? "empty" : load.shown()}
                  loading={
                    <ListSkeleton label={uiText("requirementLoading")} />
                  }
                  error={{
                    title: uiText("requirementLoadError"),
                    description: load.why(),
                    retry: load.retry,
                    retrying: load.retrying(),
                  }}
                  empty={
                    all().length && hasFilters()
                      ? {
                          title: uiText("requirementNoMatches"),
                          actions: [
                            {
                              label: uiText("clearFilters"),
                              onPress: clearFilters,
                            },
                          ],
                        }
                      : {
                          art: "requirements",
                          title: uiText("requirementEmptyTitle"),
                          description: uiText("requirementEmptyDescription"),
                          actions: canCreate()
                            ? [
                                {
                                  label: uiText("newRequirement"),
                                  icon: "plus",
                                  onPress: () => creating.set(true),
                                },
                              ]
                            : undefined,
                        }
                  }
                  announce={all().length > 0}
                />
              }
            >
              <SmoothScroll
                style={grow}
                scrollbar={false}
                contentStyle={{
                  flexDirection: "column",
                  alignItems: "stretch",
                  paddingVertical: space[8],
                  gap: space[4],
                }}
              >
                <Each of={filtered()} key={(item) => item.id}>
                  {(item) => (
                    <RequirementRow
                      item={item()}
                      project={projectName(item().projectId)}
                      selected={props.requirementId === item().id}
                      onPress={() => openRequirement(item().id)}
                    />
                  )}
                </Each>
              </SmoothScroll>
            </If>
          </View>

          <If
            when={!phone()}
            else={
              <If when={Boolean(props.requirementId) || push.leaving()}>
                <View
                  style={{
                    ...fill,
                    ...push.style(),
                    pointerEvents: push.leaving() ? "none" : "auto",
                  }}
                >
                  <Each of={[props.requirementId || leaving]}>
                    {(id) => (
                      <RequirementDetailPane
                        requirementId={id()}
                        revision={props.revision}
                        layout={props.layout}
                        onRevisionChange={(rev) => openRequirement(id(), rev)}
                        onOpenTask={props.onOpenTask}
                        onBack={() => openRequirement("")}
                      />
                    )}
                  </Each>
                </View>
              </If>
            }
          >
            <View style={grow}>
              <If
                when={props.requirementId}
                else={
                  <EmptyState
                    size="page"
                    status="empty"
                    loading={null}
                    error={null}
                    empty={{
                      art: "requirements",
                      title: uiText("requirementsTitle"),
                      description: uiText("requirementSelectHint"),
                      actions: canCreate()
                        ? [
                            {
                              label: uiText("newRequirement"),
                              icon: "plus",
                              onPress: () => creating.set(true),
                            },
                          ]
                        : undefined,
                    }}
                  />
                }
              >
                {(id) => (
                  <Each of={[id()]}>
                    {(currentId) => (
                      <RequirementDetailPane
                        requirementId={currentId()}
                        revision={props.revision}
                        layout={props.layout}
                        onRevisionChange={(rev) =>
                          openRequirement(currentId(), rev)
                        }
                        onOpenTask={props.onOpenTask}
                      />
                    )}
                  </Each>
                )}
              </If>
            </View>
          </If>
        </View>

        <If when={creating()}>
          <NewRequirementModal
            phone={phone()}
            defaultProjectId={projectFilter() || undefined}
            onCreated={(created) => {
              creating.set(false);
              if (projectFilter() && projectFilter() !== created.projectId) {
                setProjectFilter(created.projectId);
              }
              openRequirement(created.id);
            }}
            onClose={() => creating.set(false)}
          />
        </If>
      </If>
    </View>
  );
}

function RequirementRow(props: {
  item: RequirementSummary;
  project: string;
  selected: boolean;
  onPress: () => void;
}) {
  const c = colors();
  const item = () => props.item;
  const meta = () => requirementStatusMeta[item().status];
  return (
    <View
      role="button"
      accessibilityLabel={`REQ-${item().number} ${item().title}`}
      accessibilityState={{ selected: props.selected }}
      onPress={props.onPress}
      hoverStyle={{
        backgroundColor: props.selected ? c().canvas : c().selected,
      }}
      focusVisibleStyle={focusRing(c(), "inset")}
      style={{
        marginHorizontal: space[8],
        gap: space[4],
        padding: space[12],
        borderRadius: radius.md,
        borderWidth: border.hair,
        borderColor: props.selected ? c().border : "transparent",
        backgroundColor: props.selected ? c().canvas : "transparent",
        boxShadow: props.selected ? [shadow.float] : undefined,
        cursor: "pointer",
      }}
    >
      <View style={{ ...row, gap: space[8] }}>
        <Label
          variant="caption"
          tone={props.selected ? "blue" : "muted"}
          weight={props.selected ? weight.strong : weight.regular}
          mono
        >
          {uiText("requirementNumberTitle", { number: item().number })}
        </Label>
        <MonoChip
          text={uiText("requirementRevisionTag", {
            version: item().currentRevision,
          })}
          accent={props.selected}
        />
        <View style={{ flex: 1 }} />
        <Badge
          label={uiText(meta().labelKey)}
          tone={meta().tone}
          size="caption"
        />
      </View>
      <Label
        variant="small"
        weight={props.selected ? weight.strong : weight.regular}
        lines={2}
      >
        {item().title}
      </Label>
      <View style={{ ...row, gap: space[8] }}>
        <Label variant="caption" tone="muted" lines={1} style={{ flex: 1 }}>
          {[
            props.project || undefined,
            uiText("requirementAcceptanceProgress", item().acceptance),
          ]
            .filter(Boolean)
            .join(" · ")}
        </Label>
        <Label variant="caption" tone="muted">
          {relativeTime(item().updatedAt)}
        </Label>
      </View>
    </View>
  );
}
