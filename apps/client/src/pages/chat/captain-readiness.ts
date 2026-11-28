import type {
  CaptainIdentitySection,
  LlmModel,
  ProjectView,
  ProvidersView,
} from "@eta/client-contracts";
import type { useHost } from "../../services/host";

type CaptainReadinessPhase =
  | "loading"
  | "needs_model"
  | "needs_project"
  | "ready";

interface CaptainReadiness {
  phase: CaptainReadinessPhase;
  modelReady: boolean;
  modelStale: boolean;
  projectReady: boolean;
  hasAvailableModels: boolean;
  captainModel: string;
  captainModelShort: string;
  projects: ProjectView[];
  projectsLoaded: boolean;
}

function shortModelName(model: string): string {
  const trimmed = model.trim();
  if (!trimmed) return "";
  return trimmed.split(":").at(-1) ?? trimmed;
}

/**
 * Derives real Captain workspace readiness strictly from live host state.
 *
 * - Reports `"loading"` while connecting/reconnecting or while live-host readiness targets
 *   (`agents`, `projects`, `providers`, and `llm` when supported) are still loading, avoiding
 *   premature `"ready"` labels.
 * - Authoritatively detects obsolete non-empty model bindings against the shared gateway (`llm:`)
 *   and custom provider (`<providerId>:<modelId>`) lists when those sources are loaded, while
 *   keeping valid configured providers working and never gating hosts that cannot list provider models.
 * - Never invents external-source or connector setup gates.
 */
export function captainReadiness(
  host: ReturnType<typeof useHost>,
): CaptainReadiness {
  const wire = host.state();
  const { targets, missing, ops, status } = wire;
  const providersConfig = host.section<ProvidersView>("providers", "config");
  const providersLoaded = Boolean(providersConfig) && !missing.providers;
  const llmLoaded = Boolean(targets.llm && !missing.llm);
  const agentsLoaded = Boolean(targets.agents && !missing.agents);
  const projectsLoaded = Boolean(targets.projects && !missing.projects);

  const gatewayModelIds = new Set(
    host
      .list<LlmModel>("llm", "models")
      .filter((model) => model.available)
      .map((model) => `llm:${model.id}`),
  );
  const customProviders = (providersConfig?.providers ?? []).filter(
    (provider) => provider.id !== "llm",
  );
  const customModelIds = new Set(
    customProviders.flatMap((provider) =>
      provider.models.map((model) => `${provider.id}:${model.id}`),
    ),
  );
  const hasAvailableModels = gatewayModelIds.size + customModelIds.size > 0;

  const captain = host.captain();
  const identity = host.section<CaptainIdentitySection>("captain", "identity");
  const binding = identity?.runtime ? identity : captain;
  const native =
    binding?.runtime === "codex" || binding?.runtime === "antigravity";
  const captainModel =
    (identity?.runtime
      ? identity.model
      : captain?.model?.trim() || identity?.model
    )?.trim() ?? "";
  const projects = host.workspaceProjects();

  const hasLiveOps = ops.length > 0;
  const canInspectProviders =
    host.can("captain.setModel") ||
    host.can("providers.logos") ||
    host.can("providers.setPrivateNetwork") ||
    host.can("llm.refresh");
  const expectsProviders =
    hasLiveOps && canInspectProviders && !missing.providers;
  const expectsLlm = hasLiveOps && host.can("llm.refresh") && !missing.llm;
  const expectsAgents =
    hasLiveOps &&
    (host.can("captain.direct") || host.can("captain.setModel")) &&
    !missing.agents;
  const expectsProjects =
    hasLiveOps &&
    (host.can("captain.direct") || host.can("projects.create")) &&
    !missing.projects;

  const loadingTargets =
    status !== "open" ||
    (!native && expectsProviders && !providersLoaded) ||
    (!native && expectsLlm && !llmLoaded) ||
    (expectsAgents && !agentsLoaded) ||
    (expectsProjects && !projectsLoaded);

  if (loadingTargets) {
    return {
      phase: "loading",
      modelReady: false,
      modelStale: false,
      projectReady: projectsLoaded ? projects.length > 0 : false,
      hasAvailableModels,
      captainModel,
      captainModelShort: shortModelName(captainModel),
      projects,
      projectsLoaded,
    };
  }

  let modelReady = true;
  let modelStale = false;

  if (!native && !captainModel) {
    if (providersLoaded || llmLoaded) {
      modelReady = false;
    } else if (agentsLoaded && Boolean(captain) && !missing.providers) {
      modelReady = false;
    }
  } else if (!native) {
    const sep = captainModel.indexOf(":");
    const providerId = sep > 0 ? captainModel.slice(0, sep) : "";
    if (providerId === "llm") {
      if (llmLoaded) {
        modelReady = gatewayModelIds.has(captainModel);
        modelStale = !modelReady;
      } else if (missing.llm && providersLoaded) {
        modelReady = false;
        modelStale = true;
      }
    } else if (providerId) {
      if (providersLoaded) {
        const matched = customProviders.find(
          (provider) => provider.id === providerId,
        );
        if (!matched) {
          modelReady = false;
          modelStale = true;
        } else if (matched.models.length > 0) {
          modelReady = customModelIds.has(captainModel);
          modelStale = !modelReady;
        } else if (!matched.hasApiKey) {
          modelReady = false;
          modelStale = true;
        }
      }
    } else if (providersLoaded && (!host.can("llm.refresh") || llmLoaded)) {
      modelReady =
        gatewayModelIds.has(`llm:${captainModel}`) ||
        customModelIds.has(captainModel);
      modelStale = !modelReady;
    }
  }

  const projectReady = projectsLoaded ? projects.length > 0 : true;
  const phase: CaptainReadinessPhase = !modelReady
    ? "needs_model"
    : !projectReady
      ? "needs_project"
      : "ready";

  return {
    phase,
    modelReady,
    modelStale,
    projectReady,
    hasAvailableModels,
    captainModel,
    captainModelShort: shortModelName(captainModel),
    projects,
    projectsLoaded,
  };
}
