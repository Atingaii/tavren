/**
 * Which runtimes this machine has, and which models each can run.
 *
 * Asking costs something (a binary on PATH, sometimes a process that answers its model list), so
 * the answer is kept and asked again only when it is old. `peek` is the synchronous read a model
 * lookup needs; `list` is the fresh-enough read a settings screen needs.
 */
import type {
  AvailableInstallation,
  Runtime,
  RuntimeRegistry,
} from "@botiverse/oar";

/** The runtimes eta offers, in the order a picker shows them. */
export const RUNTIME_IDS = [
  "claude",
  "codex",
  "opencode",
  "pi",
  "antigravity",
  "grok",
  "qwen",
] as const;

export type RuntimeId = (typeof RUNTIME_IDS)[number];

const LABELS: Record<RuntimeId, string> = {
  claude: "Claude Code",
  codex: "Codex",
  opencode: "OpenCode",
  pi: "Pi",
  antigravity: "Antigravity (Agy)",
  grok: "Grok Build",
  qwen: "Qwen Code",
};

/**
 * Codex and Grok Build can list built-in models while signed out. Query native sign-in status
 * separately so a discoverable model is not mistaken for an authenticated runtime.
 */
const LISTS_SIGNED_OUT: ReadonlySet<RuntimeId> = new Set(["codex", "grok"]);
const NEEDS_MODEL_CATALOG: ReadonlySet<RuntimeId> = new Set([
  "codex",
  "antigravity",
]);
const EXPLICIT_AGY_SIGNIN =
  /not (?:signed|logged) in|(?:please|must) (?:sign in|log ?in|authenticate)|(?:sign[ -]?in|log[ -]?in|authentication) (?:is )?required|unauthenticated/i;

export function isRuntimeId(value: string): value is RuntimeId {
  return (RUNTIME_IDS as readonly string[]).includes(value);
}

export interface RuntimeModel {
  /** The runtime's own id for it: what `--model` takes. */
  id: string;
  name: string;
  /** The model the runtime runs when it is told none. */
  default: boolean;
  /**
   * The reasoning-effort levels it takes, in the runtime's spelling; empty when the runtime has no
   * effort setting for it (oar leaves `effortLevels` out).
   */
  efforts: string[];
  /** The runtime has one but could not say its levels this time (`effortUnavailableReason`). */
  effortsUnknown?: boolean;
}

export interface RuntimeInfo {
  id: RuntimeId;
  label: string;
  /**
   * `available`: installed and signed in, with its models. `unauthenticated`: installed, not
   * signed in. `missing`: not on this machine. `error`: asking failed (`detail` says how).
   */
  status: "available" | "unauthenticated" | "missing" | "error";
  version?: string;
  detail?: string;
  models: RuntimeModel[];
}

/** Who a runtime is signed in as and how much of its plan is used; a part it cannot say is absent. */
export interface RuntimeAccount {
  auth?:
    | { kind: "logged_in"; email?: string; plan?: string; method?: string }
    | { kind: "logged_out"; detail?: string }
    | { kind: "unknown"; detail?: string };
  usage?:
    | {
        kind: "available";
        plan?: string;
        email?: string;
        rateLimited: boolean;
        windows: { label: string; usedRatio: number; resetsAt?: string }[];
      }
    | { kind: "reauth_required"; reason?: string }
    | { kind: "unsupported"; reason?: string }
    | { kind: "error"; detail: string };
}

const messageOf = (error: unknown) =>
  error instanceof Error ? error.message : String(error);

function detectionFailure(id: RuntimeId, error: unknown): string {
  if (id !== "antigravity") return messageOf(error);
  // The ACP adapter wraps protocol errors. Report the class without sending the CLI's
  // authentication or upstream server diagnostics across the host link.
  const cause = error instanceof Error ? error.cause : undefined;
  return [error, cause].some((item) =>
    /timed? ?out|deadline/i.test(messageOf(item)),
  )
    ? "Agy timed out while checking available models"
    : "Agy is installed, but could not list available models";
}

function nativeCheckFailure(
  id: RuntimeId,
  usableModels: boolean,
  auth: "logged_in" | "logged_out" | "unknown" | undefined,
  diagnostic?: string,
): string | undefined {
  if (id === "codex" && auth !== "logged_in")
    return "Could not verify Codex sign-in on this machine";
  if (usableModels) return undefined;
  if (id === "codex") return "Codex did not report usable models";
  if (id === "antigravity") return detectionFailure(id, diagnostic);
  return undefined;
}

interface Entry {
  info: RuntimeInfo;
  installation: AvailableInstallation | undefined;
  at: number;
}

export interface RuntimeCatalogOptions {
  registry: RuntimeRegistry;
  /** How long an answer is good for. Default five minutes. */
  ttlMs?: number;
  /** How long one runtime may take to list its models. Default thirty seconds. */
  timeoutMs?: number;
}

export class RuntimeCatalog {
  readonly #registry: RuntimeRegistry;
  readonly #ttlMs: number;
  readonly #timeoutMs: number;
  readonly #entries = new Map<RuntimeId, Entry>();
  readonly #inflight = new Map<RuntimeId, Promise<Entry>>();

  constructor(options: RuntimeCatalogOptions) {
    this.#registry = options.registry;
    this.#ttlMs = options.ttlMs ?? 5 * 60_000;
    this.#timeoutMs = options.timeoutMs ?? 30_000;
  }

  runtime(id: RuntimeId): Runtime {
    return this.#registry.require(id);
  }

  /** What the user calls a runtime. */
  label(id: RuntimeId): string {
    return LABELS[id];
  }

  /** What is known about a runtime now, without asking; undefined before the first answer. */
  peek(id: RuntimeId): RuntimeInfo | undefined {
    return this.#entries.get(id)?.info;
  }

  /** Every runtime, asked again where the answer is old (`fresh` asks again regardless). */
  async list(fresh = false): Promise<RuntimeInfo[]> {
    return await Promise.all(
      RUNTIME_IDS.map(async (id) => (await this.#entry(id, fresh)).info),
    );
  }

  async lookup(id: string, fresh = false): Promise<RuntimeInfo | undefined> {
    return isRuntimeId(id) ? (await this.#entry(id, fresh)).info : undefined;
  }

  /** The installation a session opens on; throws with the reason when there is none. */
  async installation(id: RuntimeId): Promise<AvailableInstallation> {
    let entry = await this.#entry(id, false);
    // A runtime installed since the last answer should not wait out the cache.
    if (entry.installation === undefined) entry = await this.#entry(id, true);
    if (entry.installation === undefined)
      throw new Error(
        `runtime_unavailable: ${entry.info.label} ${entry.info.detail ?? "is not installed"}`,
      );
    return entry.installation;
  }

  /**
   * A runtime's sign-in and plan usage, from its own read-only queries (oar's `authStatus` and
   * `accountUsage`); undefined for a runtime that is not one of these. Each part is asked apart, so
   * a usage read that fails still leaves the sign-in said. Never cached: a settings page asks.
   */
  async account(id: string): Promise<RuntimeAccount | undefined> {
    if (!isRuntimeId(id)) return undefined;
    const runtime = this.#registry.require(id);
    if (runtime.authStatus === undefined && runtime.accountUsage === undefined)
      return {};
    const installation = await this.installation(id);
    const options = { timeoutMs: this.#timeoutMs };
    const [auth, usage] = await Promise.all([
      runtime.authStatus === undefined
        ? undefined
        : runtime.authStatus(installation, options).then(
            (status): RuntimeAccount["auth"] =>
              status.kind === "logged_in"
                ? {
                    kind: "logged_in",
                    ...(status.account?.email === undefined
                      ? {}
                      : { email: status.account.email }),
                    ...(status.account?.plan === undefined
                      ? {}
                      : { plan: status.account.plan }),
                    ...(status.account?.method === undefined
                      ? {}
                      : { method: status.account.method }),
                  }
                : {
                    kind: status.kind,
                    ...(status.detail === undefined
                      ? {}
                      : { detail: status.detail }),
                  },
            (error: unknown): RuntimeAccount["auth"] => ({
              kind: "unknown",
              detail: messageOf(error),
            }),
          ),
      runtime.accountUsage === undefined
        ? undefined
        : runtime.accountUsage(installation, options).then(
            (snapshot): RuntimeAccount["usage"] =>
              snapshot.kind === "available"
                ? {
                    kind: "available",
                    ...(snapshot.plan === undefined
                      ? {}
                      : { plan: snapshot.plan }),
                    ...(snapshot.email === undefined
                      ? {}
                      : { email: snapshot.email }),
                    rateLimited: snapshot.rateLimited,
                    windows: snapshot.windows.map((window) => ({
                      label: window.label,
                      usedRatio: window.usedRatio,
                      ...(window.resetsAt === undefined
                        ? {}
                        : { resetsAt: window.resetsAt }),
                    })),
                  }
                : {
                    // oar's `unavailable` is an expired access token: a sign-in to renew, as said.
                    kind:
                      snapshot.kind === "unavailable"
                        ? "reauth_required"
                        : snapshot.kind,
                    ...(snapshot.reason === undefined
                      ? {}
                      : { reason: snapshot.reason }),
                  },
            (error: unknown): RuntimeAccount["usage"] => ({
              kind: "error",
              detail: messageOf(error),
            }),
          ),
    ]);
    return {
      ...(auth === undefined ? {} : { auth }),
      ...(usage === undefined ? {} : { usage }),
    };
  }

  async #entry(id: RuntimeId, fresh: boolean): Promise<Entry> {
    const known = this.#entries.get(id);
    if (!fresh && known !== undefined && Date.now() - known.at < this.#ttlMs)
      return known;
    const running = this.#inflight.get(id);
    if (running !== undefined) return await running;
    const asking = this.#ask(id).finally(() => this.#inflight.delete(id));
    this.#inflight.set(id, asking);
    const entry = await asking;
    this.#entries.set(id, entry);
    return entry;
  }

  async #ask(id: RuntimeId): Promise<Entry> {
    const at = Date.now();
    const base = { id, label: LABELS[id], models: [] as RuntimeModel[] };
    let installation: AvailableInstallation | undefined;
    let version: string | undefined;
    try {
      const runtime = this.#registry.require(id);
      const snapshot = await runtime.installation?.();
      if (snapshot === undefined || snapshot.kind !== "available") {
        // Installed but not usable here (a version oar does not run, say): say why, not "missing".
        const unusableExecutable =
          NEEDS_MODEL_CATALOG.has(id) &&
          snapshot?.kind === "unsupported" &&
          "via" in snapshot;
        const detail = unusableExecutable
          ? `${LABELS[id]} is installed but could not start. Check or update the CLI on this machine.`
          : snapshot?.kind === "unsupported"
            ? `cannot run here: ${snapshot.reason}`
            : "is not installed";
        return {
          info: {
            ...base,
            status: unusableExecutable ? "error" : "missing",
            detail,
          },
          installation: undefined,
          at,
        };
      }
      installation = snapshot;
      version = snapshot.via === "executable" ? snapshot.version : undefined;
      const options = { timeoutMs: this.#timeoutMs };
      const [listed, auth] = await Promise.all([
        runtime.listModels?.(snapshot, options),
        // Asked apart where the model catalog can list unauthenticated defaults.
        LISTS_SIGNED_OUT.has(id) && runtime.authStatus !== undefined
          ? runtime.authStatus(snapshot, options).then(
              (status) => status.kind,
              () => "unknown" as const,
            )
          : undefined,
      ]);
      const listedSignIn = listed?.kind === "unauthenticated";
      // agy's ACP classifies generic -32000 session failures as unauthenticated as well.
      const needsSignIn =
        auth === "logged_out" ||
        (listedSignIn &&
          (id !== "antigravity" ||
            EXPLICIT_AGY_SIGNIN.test(listed.detail ?? "")));
      const usableModels =
        listed?.kind === "ok" &&
        listed.models.some((model) => model.disabled === undefined);
      const failedCheck = needsSignIn
        ? undefined
        : nativeCheckFailure(
            id,
            usableModels,
            auth,
            listedSignIn ? listed.detail : undefined,
          );
      const info: RuntimeInfo = {
        ...base,
        status: needsSignIn
          ? "unauthenticated"
          : failedCheck
            ? "error"
            : "available",
        ...(version === undefined ? {} : { version }),
        ...(needsSignIn
          ? {
              detail:
                id === "antigravity"
                  ? "Agy is not signed in"
                  : ((listedSignIn ? listed.detail : undefined) ??
                    "is not signed in"),
            }
          : failedCheck
            ? { detail: failedCheck }
            : listed?.kind === "unsupported"
              ? { detail: listed.reason }
              : {}),
        models:
          listed?.kind === "ok" &&
          (!NEEDS_MODEL_CATALOG.has(id) || (!needsSignIn && !failedCheck))
            ? listed.models
                .filter((model) => model.disabled === undefined)
                .map((model) => ({
                  id: model.id,
                  name: model.displayName ?? model.id,
                  default: model.default === true,
                  efforts: [...(model.effortLevels ?? [])],
                  ...(model.effortLevels === undefined &&
                  model.effortUnavailableReason !== undefined
                    ? { effortsUnknown: true }
                    : {}),
                }))
            : [],
      };
      return { info, installation: snapshot, at };
    } catch (error) {
      return {
        info: {
          ...base,
          status: "error",
          ...(version === undefined ? {} : { version }),
          detail:
            id === "antigravity" && installation === undefined
              ? "Could not detect Agy on this machine"
              : detectionFailure(id, error),
        },
        installation,
        at,
      };
    }
  }
}
