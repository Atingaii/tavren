import type { KnowledgeService } from "./service";
import type { DreamingProcessor } from "./types";

const TICK_MS = 60_000;
const TIMEOUT_MS = 120_000;

export interface DreamingSchedulerOptions {
  knowledge: KnowledgeService;
  processor: DreamingProcessor;
  available?: (() => boolean) | undefined;
  now?: (() => number) | undefined;
  warn?: ((message: string) => void) | undefined;
  intervalMs?: number | undefined;
  timeoutMs?: number | undefined;
}

export class DreamingScheduler {
  readonly #options: DreamingSchedulerOptions;
  readonly #now: () => number;
  #timer: ReturnType<typeof setInterval> | undefined;
  #active:
    | { controller: AbortController; done: Promise<string | undefined> }
    | undefined;
  #stopped = false;

  constructor(options: DreamingSchedulerOptions) {
    this.#options = options;
    this.#now = options.now ?? Date.now;
  }

  available(): boolean {
    return this.#options.available?.() ?? true;
  }

  start(): void {
    if (this.#timer !== undefined) return;
    this.#stopped = false;
    this.kick();
    this.#timer = setInterval(
      () => this.kick(),
      this.#options.intervalMs ?? TICK_MS,
    );
    this.#timer.unref();
  }

  kick(): void {
    void this.tick().catch((error: unknown) =>
      this.#options.warn?.(`[eta] Dreaming clock failed: ${String(error)}`),
    );
  }

  async stop(): Promise<void> {
    this.#stopped = true;
    clearInterval(this.#timer);
    this.#timer = undefined;
    this.#active?.controller.abort(new Error("Eta Host stopped"));
    await this.#active?.done.catch(() => undefined);
  }

  async tick(): Promise<string | undefined> {
    if (this.#stopped) return undefined;
    if (this.#active !== undefined) return await this.#active.done;
    if (!this.available()) {
      this.#options.knowledge.expireRuns(this.#now());
      return undefined;
    }
    const controller = new AbortController();
    const done = this.#run(controller).finally(() => {
      this.#active = undefined;
    });
    this.#active = { controller, done };
    return await done;
  }

  async #run(controller: AbortController): Promise<string | undefined> {
    const { knowledge, processor, warn } = this.#options;
    const timeoutMs = this.#options.timeoutMs ?? TIMEOUT_MS;
    const batch = knowledge.claim(this.#now(), timeoutMs + TICK_MS);
    if (batch === undefined) return undefined;
    const signal = controller.signal;
    const timeout = setTimeout(
      () => controller.abort(new Error("Dreaming model timed out")),
      timeoutMs,
    );
    let onAbort = (): void => undefined;
    try {
      const result =
        batch.events.length === 0
          ? { proposals: [], report: "No new project events." }
          : await Promise.race([
              Promise.resolve().then(
                async () => await processor(batch, signal),
              ),
              new Promise<never>((_resolve, reject) => {
                onAbort = () => reject(signal.reason);
                signal.addEventListener("abort", onAbort, { once: true });
              }),
            ]);
      signal.throwIfAborted();
      knowledge.complete(batch, result, this.#now());
    } catch (error) {
      knowledge.fail(
        batch.run.id,
        error instanceof Error ? error.message : String(error),
        this.#now(),
      );
      warn?.(`[eta] Dreaming run ${batch.run.id} failed: ${String(error)}`);
    } finally {
      clearTimeout(timeout);
      signal.removeEventListener("abort", onAbort);
    }
    return batch.run.id;
  }
}
