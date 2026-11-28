import type { Layout } from "../../components";
import type {
  KnowledgeCandidate,
  KnowledgeRevision,
  KnowledgeSource,
  KnowledgeStatus,
  WorkbenchEvent,
} from "../../services/workbench-types";
import { cleanup, effect, platform, signal, UrlScheme, View } from "nsh";
import {
  ActionItem,
  ActionMenu,
  Button,
  Caption,
  colors,
  Field,
  focusRing,
  grow,
  Header,
  Icon,
  Label,
  ListSkeleton,
  Markdown,
  row,
  SmoothScroll,
} from "../../components";
import { EmptyState } from "../../components/empty-state";
import { showToast } from "../../components/toast";
import {
  border,
  control,
  icon,
  sizes,
  space,
  weight,
} from "../../components/tokens";
import { uiText } from "../../i18n";
import { buildWorkspaceUrl } from "../../navigation/location";
import { relativeTime, useHost } from "../../services/host";
import { problemText } from "../../services/problem-text";
import { Badge, Callout, CopyButton, SearchField, Tabs } from "../../ui";
import {
  AddSourceModal,
  formatKnowledgeDate,
  ProposeCandidateModal,
  RollbackConfirmModal,
  SourceDetailModal,
} from "./dialogs";
import { DreamingRetroPane } from "./dreaming-pane";

type KnowledgeTab = "published" | "candidates" | "sources" | "dreaming";

const listColumnWidth = 320;
const detailMaxWidth = 840;
const candidateMaxWidth = 920;

export function KnowledgeWorkspace(props: {
  layout: Layout;
  initialProjectId?: string;
  selectedSlug?: string;
  onSelectEntry?: (projectId: string, slug: string) => void;
  onOpenPolicy: (projectId?: string) => void;
  onOpenAgents: () => void;
  onBack?: () => void;
}) {
  const host = useHost();
  const c = colors();
  const phone = () => props.layout === "phone";

  const supported = () =>
    !host.state().ops.length || host.can("knowledge.list");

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

  const activeTab = signal<KnowledgeTab>("published");
  const search = signal("");
  const selectedSlug = signal(props.selectedSlug ?? "");
  const refreshTick = signal(0);

  // Sync external deep link changes (browser Back/Forward or route jump).
  effect(() => {
    const routeProject = props.initialProjectId;
    if (routeProject && routeProject !== pickedProjectId()) {
      pickedProjectId.set(routeProject);
    }
  });
  effect(() => {
    const routeSlug = props.selectedSlug;
    if (routeSlug !== undefined && routeSlug !== selectedSlug()) {
      selectedSlug.set(routeSlug);
      if (routeSlug) activeTab.set("published");
    }
  });

  function chooseEntry(slug: string, projectId = activeProjectId()) {
    selectedSlug.set(slug);
    props.onSelectEntry?.(projectId, slug);
  }

  function entryDeepLink(slug: string): string {
    const current =
      platform.os === "web"
        ? (UrlScheme.url() ?? "http://localhost/")
        : "http://localhost/";
    return buildWorkspaceUrl(current, {
      page: "knowledge",
      knowledgeSlug: slug,
      knowledgeProject: activeProjectId() || undefined,
    });
  }

  const entries = signal<KnowledgeRevision[]>([]);
  const entriesLoading = signal(false);
  const entriesError = signal("");

  const history = signal<KnowledgeRevision[]>([]);
  const historyLoading = signal(false);

  const candidates = signal<KnowledgeCandidate[]>([]);
  const candidatesLoading = signal(false);
  const candidatesError = signal("");
  const reviewNotes = signal<Record<string, string>>({});
  const reviewingId = signal("");

  const sources = signal<KnowledgeSource[]>([]);
  const sourcesLoading = signal(false);
  const sourcesError = signal("");

  const activity = signal<WorkbenchEvent[]>([]);
  const activityLoading = signal(false);

  const status = signal<KnowledgeStatus | undefined>(undefined);
  const statusError = signal("");

  const viewingSource = signal<
    { sourceId: string; initial?: KnowledgeSource } | undefined
  >(undefined);
  const addingSource = signal(false);
  const proposing = signal<KnowledgeRevision | true | undefined>(undefined);
  const rollingBack = signal<
    { slug: string; currentVersion: number; targetVersion: number } | undefined
  >(undefined);

  function refreshAll() {
    refreshTick.update((count) => count + 1);
  }

  // Load published entries whenever project, search, or refreshTick changes.
  effect(() => {
    const projectId = activeProjectId();
    const q = search().trim();
    refreshTick();
    if (!supported() || !projectId) {
      entries.set([]);
      entriesLoading.set(false);
      entriesError.set("");
      return;
    }
    let alive = true;
    entriesLoading.set(true);
    entriesError.set("");
    void host
      .call<{ entries: KnowledgeRevision[] }>("knowledge", "list", {
        projectId,
        ...(q ? { search: q } : {}),
        limit: 100,
      })
      .then(
        (result) => {
          if (!alive) return;
          entries.set(result.entries);
          entriesLoading.set(false);
          if (
            !phone() &&
            result.entries.length > 0 &&
            !result.entries.some((item) => item.slug === selectedSlug())
          ) {
            chooseEntry(result.entries[0]!.slug, projectId);
          }
          if (result.entries.length === 0 && !props.selectedSlug) {
            selectedSlug.set("");
          }
        },
        (problem: unknown) => {
          if (!alive) return;
          entriesError.set(problemText(problem));
          entriesLoading.set(false);
        },
      );
    cleanup(() => {
      alive = false;
    });
  });

  // Load selected entry revision history.
  effect(() => {
    const projectId = activeProjectId();
    const slug = selectedSlug();
    refreshTick();
    if (!supported() || !projectId || !slug || !host.can("knowledge.history")) {
      history.set([]);
      historyLoading.set(false);
      return;
    }
    let alive = true;
    historyLoading.set(true);
    void host
      .call<{ revisions: KnowledgeRevision[] }>("knowledge", "history", {
        projectId,
        slug,
        limit: 50,
      })
      .then(
        (result) => {
          if (!alive) return;
          history.set(result.revisions);
          historyLoading.set(false);
        },
        () => {
          if (!alive) return;
          history.set([]);
          historyLoading.set(false);
        },
      );
    cleanup(() => {
      alive = false;
    });
  });

  // Load candidates, sources, activity, and Dreaming status per project.
  effect(() => {
    const projectId = activeProjectId();
    refreshTick();
    if (!supported() || !projectId) {
      candidates.set([]);
      sources.set([]);
      activity.set([]);
      status.set(undefined);
      return;
    }
    let alive = true;

    if (host.can("knowledge.candidates")) {
      candidatesLoading.set(true);
      candidatesError.set("");
      void host
        .call<{ candidates: KnowledgeCandidate[] }>("knowledge", "candidates", {
          projectId,
          limit: 100,
        })
        .then(
          (result) => {
            if (!alive) return;
            candidates.set(result.candidates);
            candidatesLoading.set(false);
          },
          (problem: unknown) => {
            if (!alive) return;
            candidatesError.set(problemText(problem));
            candidatesLoading.set(false);
          },
        );
    }

    if (host.can("knowledge.sources")) {
      sourcesLoading.set(true);
      sourcesError.set("");
      void host
        .call<{ sources: KnowledgeSource[] }>("knowledge", "sources", {
          projectId,
          limit: 100,
        })
        .then(
          (result) => {
            if (!alive) return;
            sources.set(result.sources);
            sourcesLoading.set(false);
          },
          (problem: unknown) => {
            if (!alive) return;
            sourcesError.set(problemText(problem));
            sourcesLoading.set(false);
          },
        );
    }

    if (host.can("knowledge.activity")) {
      activityLoading.set(true);
      void host
        .call<{ events: WorkbenchEvent[] }>("knowledge", "activity", {
          projectId,
          limit: 60,
        })
        .then(
          (result) => {
            if (!alive) return;
            activity.set([...result.events].reverse());
            activityLoading.set(false);
          },
          () => {
            if (!alive) return;
            activity.set([]);
            activityLoading.set(false);
          },
        );
    }

    if (host.can("knowledge.status")) {
      statusError.set("");
      void host
        .call<KnowledgeStatus>("knowledge", "status", { projectId })
        .then(
          (result) => {
            if (!alive) return;
            status.set(result);
          },
          (problem: unknown) => {
            if (!alive) return;
            statusError.set(problemText(problem));
          },
        );
    }

    cleanup(() => {
      alive = false;
    });
  });

  const selectedEntry = () =>
    entries().find((item) => item.slug === selectedSlug());
  const pendingCandidates = () =>
    candidates().filter((item) => item.state === "pending");
  const reviewedCandidates = () =>
    candidates().filter((item) => item.state !== "pending");
  const sourceById = (id: string) => sources().find((item) => item.id === id);

  function openSource(sourceId: string) {
    viewingSource.set({ sourceId, initial: sourceById(sourceId) });
  }

  function setNote(candidateId: string, value: string) {
    reviewNotes.update((prev) => ({ ...prev, [candidateId]: value }));
  }

  async function publishCandidate(candidate: KnowledgeCandidate) {
    if (reviewingId()) return;
    reviewingId.set(candidate.id);
    try {
      const note = (reviewNotes()[candidate.id] ?? "").trim();
      const result = await host.call<{ entry: KnowledgeRevision }>(
        "knowledge",
        "publish",
        {
          projectId: activeProjectId(),
          candidateId: candidate.id,
          ...(note ? { note } : {}),
        },
      );
      showToast({
        title: uiText("knowledgePublishedToast", {
          slug: result.entry.slug,
          version: result.entry.version,
        }),
      });
      chooseEntry(result.entry.slug);
      refreshAll();
    } catch (problem) {
      showToast({
        title: uiText("saveFailed"),
        body: problemText(problem),
        tone: "red",
      });
    } finally {
      reviewingId.set("");
    }
  }

  async function rejectCandidate(candidate: KnowledgeCandidate) {
    if (reviewingId()) return;
    reviewingId.set(candidate.id);
    try {
      const note = (reviewNotes()[candidate.id] ?? "").trim();
      await host.call("knowledge", "reject", {
        projectId: activeProjectId(),
        candidateId: candidate.id,
        ...(note ? { note } : {}),
      });
      showToast({ title: uiText("knowledgeRejectedToast") });
      refreshAll();
    } catch (problem) {
      showToast({
        title: uiText("saveFailed"),
        body: problemText(problem),
        tone: "red",
      });
    } finally {
      reviewingId.set("");
    }
  }

  return (
    <View style={{ ...grow, backgroundColor: c().canvas }}>
      <Header
        title={uiText("knowledgeTitle")}
        layout={props.layout}
        onBack={props.onBack}
        inset={space[16]}
        end={space[12]}
      >
        <View style={{ flex: 1 }} />
        <If when={supported() && projects().length > 0}>
          <View style={{ ...row, gap: space[8], flexWrap: "wrap" }}>
            <ActionMenu
              label={uiText("knowledgeProjectSelector")}
              value={
                activeProject()?.name ?? uiText("knowledgeProjectSelector")
              }
              truncateValue
              triggerStyle={{ height: control.sm }}
            >
              <Each of={projects()} key={(project) => project.id}>
                {(project) => (
                  <ActionItem
                    label={project().name}
                    detail={project().display}
                    checked={activeProjectId() === project().id}
                    onSelect={() => {
                      pickedProjectId.set(project().id);
                      chooseEntry("", project().id);
                    }}
                  />
                )}
              </Each>
            </ActionMenu>
            <If when={!phone() && host.can("workbenchPolicy.get")}>
              <Button
                label={uiText("knowledgeProjectPolicyButton")}
                icon="lock"
                tone="plain"
                size={control.sm}
                onPress={() => props.onOpenPolicy(activeProjectId())}
              />
            </If>
            <If when={host.can("knowledge.propose")}>
              <Button
                label={uiText("knowledgeProposeEntry")}
                icon="plus"
                tone="primary"
                size={control.sm}
                onPress={() => proposing.set(true)}
              />
            </If>
            <Button
              label={uiText("knowledgeRefresh")}
              icon="refresh"
              iconOnly
              tone="ghost"
              size={control.sm}
              onPress={refreshAll}
            />
          </View>
        </If>
      </Header>

      <If
        when={supported()}
        else={
          <EmptyState
            size="page"
            status="empty"
            loading={null}
            error={null}
            empty={{
              art: "book",
              title: uiText("knowledgeUnavailableTitle"),
              description: uiText("knowledgeUnavailableDescription"),
            }}
          />
        }
      >
        <If
          when={activeProjectId()}
          else={
            <EmptyState
              size="page"
              status="empty"
              loading={null}
              error={null}
              empty={{
                art: "book",
                title: uiText("knowledgeNoProjectTitle"),
                description: uiText("knowledgeNoProjectDescription"),
              }}
            />
          }
        >
          <If
            when={
              status() && !status()!.available && activeTab() !== "dreaming"
            }
          >
            <View
              style={{
                paddingHorizontal: space[16],
                paddingVertical: space[8],
                borderBottomWidth: 1,
                borderColor: c().border,
                backgroundColor: c().warningFill,
              }}
            >
              <View style={{ ...row, gap: space[8], flexWrap: "wrap" }}>
                <Icon name="warning" size={icon.sm} tone="warningInk" />
                <Label
                  variant="caption"
                  tone="warningInk"
                  style={{ flex: 1, minWidth: 0 }}
                >
                  {`${uiText("knowledgeModelMissingTitle")} — ${uiText("knowledgeModelMissingDescription")}`}
                </Label>
                <Button
                  label={uiText("knowledgeOpenAgentSettings")}
                  size={control.sm}
                  onPress={props.onOpenAgents}
                />
              </View>
            </View>
          </If>

          <Tabs
            value={activeTab()}
            stretch={phone()}
            labelVariant={phone() ? "caption" : "small"}
            boldActive
            options={[
              {
                value: "published" as const,
                label: uiText("knowledgeTabPublished"),
                count: entries().length,
              },
              {
                value: "candidates" as const,
                label: uiText("knowledgeTabCandidates"),
                count: pendingCandidates().length,
              },
              {
                value: "sources" as const,
                label: uiText("knowledgeTabSources"),
                count: sources().length,
              },
              {
                value: "dreaming" as const,
                label: uiText("knowledgeTabDreaming"),
              },
            ]}
            onChange={activeTab.set}
          />

          <If when={activeTab() === "published"}>
            <View style={{ ...row, ...grow, alignItems: "stretch" }}>
              <If when={!phone() || !selectedEntry()}>
                <View
                  style={
                    phone()
                      ? grow
                      : {
                          width:
                            props.layout === "desktop"
                              ? listColumnWidth
                              : sizes.tabletList,
                          flexShrink: 0,
                          borderRightWidth: 1,
                          borderColor: c().border,
                          backgroundColor: c().surface,
                        }
                  }
                >
                  <View
                    style={{
                      padding: space[12],
                      borderBottomWidth: 1,
                      borderColor: c().border,
                    }}
                  >
                    <SearchField
                      label={uiText("knowledgeSearchPlaceholder")}
                      placeholder={uiText("knowledgeSearchPlaceholder")}
                      value={search()}
                      compact
                      onChange={search.set}
                    />
                  </View>
                  <If when={entriesError()}>
                    {(message) => (
                      <View style={{ padding: space[12] }}>
                        <Callout
                          tone="danger"
                          icon="warning"
                          title={uiText("knowledgeLoadErrorTitle")}
                          description={message()}
                        />
                      </View>
                    )}
                  </If>
                  <If
                    when={entries().length > 0}
                    else={
                      <EmptyState
                        size="page"
                        width="narrow"
                        status={
                          entriesLoading()
                            ? "loading"
                            : entriesError()
                              ? "error"
                              : "empty"
                        }
                        loading={
                          <ListSkeleton label={uiText("loadingEllipsis")} />
                        }
                        error={{
                          title: uiText("knowledgeLoadErrorTitle"),
                          description: entriesError(),
                          retry: refreshAll,
                        }}
                        empty={
                          search().trim()
                            ? {
                                art: "search",
                                title: uiText("knowledgeEmptySearchTitle"),
                                description: uiText(
                                  "knowledgeEmptySearchDescription",
                                ),
                                actions: [
                                  {
                                    label: uiText("clearFilters"),
                                    onPress: () => search.set(""),
                                  },
                                ],
                              }
                            : {
                                art: "book",
                                title: uiText("knowledgeEmptyPublishedTitle"),
                                description: uiText(
                                  "knowledgeEmptyPublishedDescription",
                                ),
                                actions: host.can("knowledge.propose")
                                  ? [
                                      {
                                        label: uiText("knowledgeProposeEntry"),
                                        icon: "plus",
                                        onPress: () => proposing.set(true),
                                      },
                                    ]
                                  : undefined,
                              }
                        }
                      />
                    }
                  >
                    <SmoothScroll style={grow} scrollbar={false}>
                      <Each of={entries()} key={(entry) => entry.slug}>
                        {(entry) => {
                          const isSelected = () =>
                            selectedSlug() === entry().slug;
                          return (
                            <View
                              role="button"
                              accessibilityLabel={`${entry().title} (${entry().slug})`}
                              accessibilityState={{ selected: isSelected() }}
                              onPress={() => chooseEntry(entry().slug)}
                              hoverStyle={{ backgroundColor: c().selected }}
                              focusVisibleStyle={focusRing(c(), "inset")}
                              style={{
                                gap: space[4],
                                paddingVertical: space[12],
                                paddingLeft: isSelected()
                                  ? space[16] - border.thick
                                  : space[16],
                                paddingRight: space[12],
                                borderLeftWidth: isSelected()
                                  ? border.thick
                                  : 0,
                                borderLeftColor: isSelected()
                                  ? c().blue
                                  : "transparent",
                                borderBottomWidth: 1,
                                borderBottomColor: c().border,
                                backgroundColor: isSelected()
                                  ? c().selected
                                  : c().canvas,
                                cursor: "pointer",
                              }}
                            >
                              <View style={{ ...row, gap: space[8] }}>
                                <Label
                                  variant="caption"
                                  tone="muted"
                                  mono
                                  lines={1}
                                  style={{ flex: 1 }}
                                >
                                  {entry().slug}
                                </Label>
                                <Badge
                                  label={uiText("knowledgeVersionTag", {
                                    version: entry().version,
                                  })}
                                  tone="blue"
                                  variant="outline"
                                  size="caption"
                                />
                              </View>
                              <Label
                                variant="small"
                                weight={
                                  isSelected() ? weight.strong : weight.regular
                                }
                                lines={2}
                              >
                                {entry().title}
                              </Label>
                              <Label variant="caption" tone="muted">
                                {relativeTime(entry().createdAt)}
                              </Label>
                            </View>
                          );
                        }}
                      </Each>
                    </SmoothScroll>
                  </If>
                </View>
              </If>

              <If when={!phone() || Boolean(selectedEntry())}>
                <View style={grow}>
                  <If
                    when={selectedEntry()}
                    else={
                      <EmptyState
                        size="page"
                        status="empty"
                        loading={null}
                        error={null}
                        empty={{
                          art: "book",
                          title: uiText("knowledgeTitle"),
                          description: uiText("knowledgeSelectEntryHint"),
                        }}
                      />
                    }
                  >
                    {(entry) => (
                      <SmoothScroll style={grow}>
                        <View
                          style={{
                            width: "100%",
                            maxWidth: detailMaxWidth,
                            alignSelf: "center",
                            padding: phone() ? space[16] : space[24],
                            gap: space[16],
                          }}
                        >
                          <If when={phone()}>
                            <View style={{ alignSelf: "flex-start" }}>
                              <Button
                                label={uiText("back")}
                                icon="arrowLeft"
                                tone="ghost"
                                size={control.sm}
                                onPress={() => chooseEntry("")}
                              />
                            </View>
                          </If>

                          <View style={{ gap: space[8] }}>
                            <View
                              style={{
                                ...row,
                                flexWrap: "wrap",
                                gap: space[8],
                              }}
                            >
                              <Label variant="caption" tone="muted" mono>
                                {entry().slug}
                              </Label>
                              <Badge
                                label={`${uiText("knowledgeVersionTag", {
                                  version: entry().version,
                                })} · ${uiText("knowledgeCurrentRevision")}`}
                                tone="blue"
                                size="caption"
                              />
                              <If when={entry().rollbackFrom !== null}>
                                <Badge
                                  label={uiText("knowledgeRollbackFromTag", {
                                    version: entry().rollbackFrom!,
                                  })}
                                  tone="warning"
                                  size="caption"
                                />
                              </If>
                              <View style={{ flex: 1 }} />
                              <CopyButton
                                value={entryDeepLink(entry().slug)}
                                label={uiText("knowledgeCopyEntryLink")}
                                iconOnly
                                tone="ghost"
                                size={control.sm}
                              />
                              <If when={host.can("knowledge.propose")}>
                                <Button
                                  label={uiText("knowledgeProposeEntry")}
                                  icon="pencil"
                                  tone="plain"
                                  size={control.sm}
                                  onPress={() => proposing.set(entry())}
                                />
                              </If>
                            </View>
                            <Label variant="title" weight={weight.strong}>
                              {entry().title}
                            </Label>
                            <Label variant="caption" tone="muted">
                              {formatKnowledgeDate(entry().createdAt)}
                            </Label>
                          </View>

                          <View
                            style={{
                              padding: space[16],
                              borderWidth: 1,
                              borderColor: c().border,
                              backgroundColor: c().canvas,
                            }}
                          >
                            <Markdown value={entry().body} />
                          </View>

                          <View
                            style={{
                              padding: space[12],
                              gap: space[8],
                              borderWidth: 1,
                              borderColor: c().border,
                              backgroundColor: c().surface,
                            }}
                          >
                            <Caption
                              text={uiText("knowledgeProvenanceSection")}
                            />
                            <If
                              when={
                                entry().sourceIds.length > 0 ||
                                entry().eventSequences.length > 0
                              }
                              else={
                                <Label variant="caption" tone="muted">
                                  {uiText("knowledgeNoProvenance")}
                                </Label>
                              }
                            >
                              <If when={entry().sourceIds.length > 0}>
                                <View style={{ gap: space[4] }}>
                                  <Label variant="caption" tone="muted">
                                    {uiText("knowledgeCitedSources")}
                                  </Label>
                                  <View
                                    style={{
                                      ...row,
                                      flexWrap: "wrap",
                                      gap: space[8],
                                    }}
                                  >
                                    <Each of={entry().sourceIds}>
                                      {(sourceId) => (
                                        <Button
                                          label={
                                            sourceById(sourceId())?.title ??
                                            sourceId()
                                          }
                                          icon="file"
                                          tone="plain"
                                          size={control.sm}
                                          onPress={() => openSource(sourceId())}
                                        />
                                      )}
                                    </Each>
                                  </View>
                                </View>
                              </If>
                              <If when={entry().eventSequences.length > 0}>
                                <View style={{ gap: space[4] }}>
                                  <Label variant="caption" tone="muted">
                                    {uiText("knowledgeCitedEvents")}
                                  </Label>
                                  <View
                                    style={{
                                      ...row,
                                      flexWrap: "wrap",
                                      gap: space[4],
                                    }}
                                  >
                                    <Each of={entry().eventSequences}>
                                      {(seq) => (
                                        <Badge
                                          label={`#${seq()}`}
                                          variant="outline"
                                          size="caption"
                                        />
                                      )}
                                    </Each>
                                  </View>
                                </View>
                              </If>
                            </If>
                          </View>

                          <View style={{ gap: space[8] }}>
                            <Caption
                              text={uiText("knowledgeRevisionHistory")}
                            />
                            <If when={historyLoading()}>
                              <Label variant="caption" tone="muted">
                                {uiText("loadingEllipsis")}
                              </Label>
                            </If>
                            <Each
                              of={history()}
                              key={(rev) => `${rev.slug}:${rev.version}`}
                            >
                              {(rev) => (
                                <View
                                  style={{
                                    ...row,
                                    flexWrap: "wrap",
                                    gap: space[8],
                                    padding: space[12],
                                    borderWidth: 1,
                                    borderColor: c().border,
                                    backgroundColor: c().surface,
                                  }}
                                >
                                  <Badge
                                    label={uiText("knowledgeVersionTag", {
                                      version: rev().version,
                                    })}
                                    tone={
                                      rev().version === entry().version
                                        ? "blue"
                                        : "neutral"
                                    }
                                    variant={
                                      rev().version === entry().version
                                        ? "soft"
                                        : "outline"
                                    }
                                    size="caption"
                                  />
                                  <View
                                    style={{
                                      flex: 1,
                                      minWidth: 0,
                                      gap: space[2],
                                    }}
                                  >
                                    <View style={{ ...row, gap: space[8] }}>
                                      <Label
                                        variant="small"
                                        lines={1}
                                        style={{ flex: 1 }}
                                      >
                                        {rev().title}
                                      </Label>
                                      <If
                                        when={rev().version === entry().version}
                                      >
                                        <Badge
                                          label={uiText(
                                            "knowledgeCurrentRevision",
                                          )}
                                          tone="blue"
                                          variant="outline"
                                          size="caption"
                                        />
                                      </If>
                                    </View>
                                    <Label variant="caption" tone="muted">
                                      {[
                                        formatKnowledgeDate(rev().createdAt),
                                        rev().rollbackFrom !== null
                                          ? uiText("knowledgeRollbackFromTag", {
                                              version: rev().rollbackFrom!,
                                            })
                                          : undefined,
                                      ]
                                        .filter(Boolean)
                                        .join(" · ")}
                                    </Label>
                                  </View>
                                  <If
                                    when={
                                      rev().version !== entry().version &&
                                      host.can("knowledge.rollback")
                                    }
                                  >
                                    <Button
                                      label={uiText("knowledgeRollbackAction", {
                                        version: rev().version,
                                      })}
                                      icon="refresh"
                                      tone="plain"
                                      size={control.sm}
                                      onPress={() =>
                                        rollingBack.set({
                                          slug: entry().slug,
                                          currentVersion: entry().version,
                                          targetVersion: rev().version,
                                        })
                                      }
                                    />
                                  </If>
                                </View>
                              )}
                            </Each>
                          </View>
                        </View>
                      </SmoothScroll>
                    )}
                  </If>
                </View>
              </If>
            </View>
          </If>

          <If when={activeTab() === "candidates"}>
            <SmoothScroll style={grow}>
              <View
                style={{
                  width: "100%",
                  maxWidth: candidateMaxWidth,
                  alignSelf: "center",
                  padding: phone() ? space[16] : space[24],
                  gap: space[16],
                }}
              >
                <If when={candidatesError()}>
                  {(message) => (
                    <Callout
                      tone="danger"
                      icon="warning"
                      title={uiText("knowledgeLoadErrorTitle")}
                      description={message()}
                    />
                  )}
                </If>
                <If
                  when={candidates().length > 0}
                  else={
                    <EmptyState
                      size="page"
                      status={candidatesLoading() ? "loading" : "empty"}
                      loading={
                        <ListSkeleton label={uiText("loadingEllipsis")} />
                      }
                      error={null}
                      empty={{
                        art: "book",
                        title: uiText("knowledgeNoCandidatesTitle"),
                        description: uiText("knowledgeNoCandidatesDescription"),
                        actions: host.can("knowledge.propose")
                          ? [
                              {
                                label: uiText("knowledgeProposeEntry"),
                                icon: "plus",
                                onPress: () => proposing.set(true),
                              },
                            ]
                          : undefined,
                      }}
                    />
                  }
                >
                  <If when={pendingCandidates().length > 0}>
                    <View style={{ gap: space[12] }}>
                      <Caption
                        text={`${uiText("knowledgeCandidatesPending")} (${pendingCandidates().length})`}
                      />
                      <Each of={pendingCandidates()} key={(item) => item.id}>
                        {(item) => (
                          <CandidateCard
                            candidate={item()}
                            note={reviewNotes()[item().id] ?? ""}
                            busy={reviewingId() === item().id}
                            canPublish={host.can("knowledge.publish")}
                            canReject={host.can("knowledge.reject")}
                            sourceTitle={(id) => sourceById(id)?.title ?? id}
                            onNote={(value) => setNote(item().id, value)}
                            onOpenSource={openSource}
                            onPublish={() => void publishCandidate(item())}
                            onReject={() => void rejectCandidate(item())}
                          />
                        )}
                      </Each>
                    </View>
                  </If>

                  <If when={reviewedCandidates().length > 0}>
                    <View style={{ gap: space[12] }}>
                      <Caption
                        text={`${uiText("knowledgeCandidatesReviewed")} (${reviewedCandidates().length})`}
                      />
                      <Each of={reviewedCandidates()} key={(item) => item.id}>
                        {(item) => (
                          <CandidateCard
                            candidate={item()}
                            note=""
                            busy={false}
                            canPublish={false}
                            canReject={false}
                            sourceTitle={(id) => sourceById(id)?.title ?? id}
                            onNote={() => {}}
                            onOpenSource={openSource}
                            onPublish={() => {}}
                            onReject={() => {}}
                          />
                        )}
                      </Each>
                    </View>
                  </If>
                </If>
              </View>
            </SmoothScroll>
          </If>

          <If when={activeTab() === "sources"}>
            <SmoothScroll style={grow}>
              <View
                style={{
                  width: "100%",
                  maxWidth: candidateMaxWidth,
                  alignSelf: "center",
                  padding: phone() ? space[16] : space[24],
                  gap: space[20],
                }}
              >
                <View style={{ gap: space[12] }}>
                  <View
                    style={{
                      ...row,
                      justifyContent: "space-between",
                      gap: space[8],
                    }}
                  >
                    <Caption text={uiText("knowledgeSourcesSection")} />
                    <If when={host.can("knowledge.addSource")}>
                      <Button
                        label={uiText("knowledgeAddSource")}
                        icon="plus"
                        tone="primary"
                        size={control.sm}
                        onPress={() => addingSource.set(true)}
                      />
                    </If>
                  </View>
                  <If when={sourcesError()}>
                    {(message) => (
                      <Callout tone="danger" icon="warning" title={message()} />
                    )}
                  </If>
                  <If
                    when={sources().length > 0}
                    else={
                      <View
                        style={{
                          padding: space[16],
                          borderWidth: 1,
                          borderColor: c().border,
                          backgroundColor: c().surface,
                        }}
                      >
                        <Label variant="small" tone="muted">
                          {sourcesLoading()
                            ? uiText("loadingEllipsis")
                            : uiText("knowledgeNoSources")}
                        </Label>
                      </View>
                    }
                  >
                    <View
                      style={{
                        borderWidth: 1,
                        borderColor: c().border,
                      }}
                    >
                      <Each of={sources()} key={(src) => src.id}>
                        {(src) => (
                          <View
                            role="button"
                            accessibilityLabel={src().title}
                            onPress={() => openSource(src().id)}
                            hoverStyle={{ backgroundColor: c().selected }}
                            focusVisibleStyle={focusRing(c(), "inset")}
                            style={{
                              ...row,
                              gap: space[12],
                              padding: space[12],
                              borderBottomWidth: 1,
                              borderColor: c().border,
                              backgroundColor: c().canvas,
                              cursor: "pointer",
                            }}
                          >
                            <Icon name="file" size={icon.md} tone="muted" />
                            <View
                              style={{ flex: 1, minWidth: 0, gap: space[2] }}
                            >
                              <Label
                                variant="small"
                                weight={weight.strong}
                                lines={1}
                              >
                                {src().title}
                              </Label>
                              <Label
                                variant="caption"
                                tone="muted"
                                mono
                                lines={1}
                              >
                                {`${src().origin} · ${src().sourceVersion} · #${src().eventSequence} · ${src().sha256.slice(0, 10)}`}
                              </Label>
                            </View>
                            <Label variant="caption" tone="muted">
                              {relativeTime(src().createdAt)}
                            </Label>
                            <Icon name="right" size={icon.sm} tone="muted" />
                          </View>
                        )}
                      </Each>
                    </View>
                  </If>
                </View>

                <View style={{ gap: space[12] }}>
                  <Caption text={uiText("knowledgeActivitySection")} />
                  <If
                    when={activity().length > 0}
                    else={
                      <View
                        style={{
                          padding: space[16],
                          borderWidth: 1,
                          borderColor: c().border,
                          backgroundColor: c().surface,
                        }}
                      >
                        <Label variant="small" tone="muted">
                          {activityLoading()
                            ? uiText("loadingEllipsis")
                            : uiText("knowledgeNoActivity")}
                        </Label>
                      </View>
                    }
                  >
                    <View
                      style={{
                        borderWidth: 1,
                        borderColor: c().border,
                      }}
                    >
                      <Each of={activity()} key={(evt) => evt.id}>
                        {(evt) => (
                          <View
                            style={{
                              ...row,
                              flexWrap: "wrap",
                              gap: space[8],
                              padding: space[12],
                              borderBottomWidth: 1,
                              borderColor: c().border,
                              backgroundColor: c().surface,
                            }}
                          >
                            <Badge
                              label={`#${evt().sequence}`}
                              variant="outline"
                              size="caption"
                            />
                            <Label
                              variant="caption"
                              weight={weight.strong}
                              mono
                              style={{ flex: 1, minWidth: 0 }}
                            >
                              {evt().type}
                            </Label>
                            <Label variant="caption" tone="muted" mono>
                              {evt().source}
                            </Label>
                            <Label variant="caption" tone="muted">
                              {formatKnowledgeDate(evt().occurredAt)}
                            </Label>
                          </View>
                        )}
                      </Each>
                    </View>
                  </If>
                </View>
              </View>
            </SmoothScroll>
          </If>

          <If when={activeTab() === "dreaming"}>
            <DreamingRetroPane
              projectId={activeProjectId()}
              status={status()}
              statusError={statusError()}
              phone={phone()}
              onStatusChanged={refreshAll}
              onOpenAgents={props.onOpenAgents}
            />
          </If>
        </If>
      </If>

      <If when={viewingSource()}>
        {(target) => (
          <SourceDetailModal
            projectId={activeProjectId()}
            sourceId={target().sourceId}
            initial={target().initial}
            phone={phone()}
            onClose={() => viewingSource.set(undefined)}
          />
        )}
      </If>

      <If when={addingSource()}>
        <AddSourceModal
          projectId={activeProjectId()}
          phone={phone()}
          onAdded={() => {
            addingSource.set(false);
            refreshAll();
          }}
          onClose={() => addingSource.set(false)}
        />
      </If>

      <If when={proposing()}>
        {(draft) => (
          <ProposeCandidateModal
            projectId={activeProjectId()}
            sources={sources()}
            initial={
              draft() === true ? undefined : (draft() as KnowledgeRevision)
            }
            phone={phone()}
            onCreated={() => {
              proposing.set(undefined);
              activeTab.set("candidates");
              refreshAll();
            }}
            onClose={() => proposing.set(undefined)}
          />
        )}
      </If>

      <If when={rollingBack()}>
        {(target) => (
          <RollbackConfirmModal
            projectId={activeProjectId()}
            slug={target().slug}
            currentVersion={target().currentVersion}
            targetVersion={target().targetVersion}
            phone={phone()}
            onRolledBack={() => {
              rollingBack.set(undefined);
              refreshAll();
            }}
            onClose={() => rollingBack.set(undefined)}
          />
        )}
      </If>
    </View>
  );
}

function CandidateCard(props: {
  candidate: KnowledgeCandidate;
  note: string;
  busy: boolean;
  canPublish: boolean;
  canReject: boolean;
  sourceTitle: (id: string) => string;
  onNote: (value: string) => void;
  onOpenSource: (id: string) => void;
  onPublish: () => void;
  onReject: () => void;
}) {
  const c = colors();
  const item = () => props.candidate;
  const stateBadge = () => {
    switch (item().state) {
      case "pending":
        return {
          label: uiText("knowledgeCandidateStatePending"),
          tone: "warning" as const,
        };
      case "published":
        return {
          label:
            item().publishedVersion !== null
              ? `${uiText("knowledgeCandidateStatePublished")} v${item().publishedVersion}`
              : uiText("knowledgeCandidateStatePublished"),
          tone: "green" as const,
        };
      case "rejected":
        return {
          label: uiText("knowledgeCandidateStateRejected"),
          tone: "red" as const,
        };
    }
  };

  return (
    <View
      style={{
        padding: space[16],
        gap: space[12],
        borderWidth: 1,
        borderColor: item().state === "pending" ? c().warning : c().border,
        backgroundColor: c().surface,
      }}
    >
      <View style={{ ...row, flexWrap: "wrap", gap: space[8] }}>
        <Badge
          label={stateBadge().label}
          tone={stateBadge().tone}
          size="caption"
        />
        <Label variant="caption" tone="muted" mono>
          {item().slug}
        </Label>
        <Badge
          label={uiText("knowledgeCandidateBaseVersion", {
            version: item().baseVersion,
          })}
          variant="outline"
          size="caption"
        />
        <If when={item().dreamRunId}>
          {(runId) => (
            <Badge
              label={uiText("knowledgeCandidateDreamRun", {
                id: runId().slice(0, 8),
              })}
              tone="blue"
              variant="outline"
              size="caption"
            />
          )}
        </If>
        <View style={{ flex: 1 }} />
        <Label variant="caption" tone="muted">
          {formatKnowledgeDate(item().createdAt)}
        </Label>
      </View>

      <Label variant="subtitle" weight={weight.strong}>
        {item().title}
      </Label>

      <View style={{ gap: space[4] }}>
        <Label variant="caption" tone="muted">
          {uiText("knowledgeCandidateRationale")}
        </Label>
        <Label variant="small">{item().rationale}</Label>
      </View>

      <View
        style={{
          padding: space[12],
          borderWidth: 1,
          borderColor: c().border,
          backgroundColor: c().canvas,
        }}
      >
        <Markdown value={item().body} dense />
      </View>

      <If
        when={item().sourceIds.length > 0 || item().eventSequences.length > 0}
      >
        <View style={{ ...row, flexWrap: "wrap", gap: space[8] }}>
          <Each of={item().sourceIds}>
            {(sourceId) => (
              <Button
                label={props.sourceTitle(sourceId())}
                icon="file"
                tone="plain"
                size={control.sm}
                onPress={() => props.onOpenSource(sourceId())}
              />
            )}
          </Each>
          <Each of={item().eventSequences}>
            {(seq) => (
              <Badge label={`#${seq()}`} variant="outline" size="caption" />
            )}
          </Each>
        </View>
      </If>

      <If
        when={
          item().state === "pending" && (props.canPublish || props.canReject)
        }
      >
        <View style={{ gap: space[8] }}>
          <Field
            label={uiText("knowledgeCandidateReviewNotePlaceholder")}
            placeholder={uiText("knowledgeCandidateReviewNotePlaceholder")}
            value={props.note}
            compact
            onChange={props.onNote}
          />
          <View style={{ ...row, justifyContent: "flex-end", gap: space[8] }}>
            <If when={props.canReject}>
              <Button
                label={uiText("knowledgeRejectAction")}
                icon="close"
                tone="danger"
                size={control.sm}
                busy={props.busy}
                onPress={props.onReject}
              />
            </If>
            <If when={props.canPublish}>
              <Button
                label={uiText("knowledgePublishAction")}
                icon="check"
                tone="primary"
                size={control.sm}
                busy={props.busy}
                onPress={props.onPublish}
              />
            </If>
          </View>
        </View>
      </If>

      <If when={item().reviewNote}>
        {(note) => (
          <Label variant="caption" tone="mutedInk">
            {note()}
          </Label>
        )}
      </If>
    </View>
  );
}
