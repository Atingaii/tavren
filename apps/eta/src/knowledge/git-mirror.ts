import type { WorkbenchEventStore } from "../workbench-events/store";
import type { KnowledgeService } from "./service";
import type { KnowledgeRevision } from "./types";
import {
  lstat,
  mkdir,
  readdir,
  readFile,
  realpath,
  rename,
  unlink,
  writeFile,
} from "node:fs/promises";
import { join } from "node:path";
import process from "node:process";

const CONSUMER = "knowledge-git";
const PUBLISHED = "knowledge.updated";
const TICK_MS = 60_000;

interface KnowledgeGitMirrorOptions {
  root: string;
  knowledge: KnowledgeService;
  events: WorkbenchEventStore;
  warn?: ((message: string) => void) | undefined;
}

async function existingPath(path: string) {
  return await lstat(path).catch((error: unknown) => {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    return undefined;
  });
}

function markdown(entry: KnowledgeRevision): string {
  return [
    `# ${entry.title.replaceAll(/[\r\n]/gu, " ")}`,
    "",
    entry.body.trimEnd(),
    "",
    "---",
    `Revision ${entry.version}${entry.rollbackFrom === null ? "" : ` (restored from ${entry.rollbackFrom})`}`,
    ...entry.sourceIds.map((id) => `- Source ID ${id}`),
    ...entry.eventSequences.map((sequence) => `- Event ${sequence}`),
    "",
  ].join("\n");
}

/** Git is a recoverable mirror. An approved DB revision is authoritative even if Git is offline. */
export class KnowledgeGitMirror {
  readonly #options: KnowledgeGitMirrorOptions;

  #timer: ReturnType<typeof setInterval> | undefined;
  #active: Promise<number> | undefined;
  #stopped = false;

  constructor(options: KnowledgeGitMirrorOptions) {
    this.#options = options;
  }

  start(): void {
    if (this.#timer !== undefined) return;
    this.#stopped = false;
    this.kick();
    this.#timer = setInterval(() => this.kick(), TICK_MS);
    this.#timer.unref();
  }

  async stop(): Promise<void> {
    this.#stopped = true;
    clearInterval(this.#timer);
    this.#timer = undefined;
    await this.#active?.catch(() => undefined);
  }

  kick(): void {
    void this.sync().catch((error: unknown) => {
      this.#options.warn?.(
        `[eta] engineering-home sync failed: ${String(error)}`,
      );
    });
  }

  checkpoint(projectId: string): number {
    return this.#options.events.checkpoint(CONSUMER, projectId);
  }

  async sync(): Promise<number> {
    if (this.#stopped) return 0;
    if (this.#active !== undefined) return await this.#active;
    this.#active = this.#drain().finally(() => {
      this.#active = undefined;
    });
    return await this.#active;
  }

  async #drain(): Promise<number> {
    const { events, knowledge, root } = this.#options;
    const projects = events.pendingProjects(CONSUMER, PUBLISHED);
    if (projects.length === 0) return 0;
    await this.#ensureRepo();
    const realRoot = await realpath(root);
    let synced = 0;
    for (const projectId of projects) {
      if (!/^[a-z0-9-]{1,80}$/u.test(projectId))
        throw new Error("project ID cannot be used as a Git path");
      let cursor = this.checkpoint(projectId);
      for (const event of events.after(projectId, cursor, 100, PUBLISHED)) {
        if (this.#stopped) return synced;
        const { slug, version } = event.payload;
        if (typeof slug !== "string" || typeof version !== "number")
          throw new Error("knowledge event has no revision reference");
        const entry = knowledge.revision(projectId, slug, version);
        if (entry === undefined)
          throw new Error("published knowledge revision is missing");
        await this.#commit(realRoot, entry);
        if (!events.acknowledge(CONSUMER, projectId, cursor, event.sequence))
          throw new Error("engineering-home checkpoint changed during sync");
        cursor = event.sequence;
        synced++;
      }
    }
    return synced;
  }

  async #ensureRepo(): Promise<void> {
    const { root } = this.#options;
    await mkdir(root, { recursive: true, mode: 0o700 });
    if (!(await lstat(root)).isDirectory())
      throw new Error("engineering-home must be a local directory");
    const git = await existingPath(join(root, ".git"));
    if (git?.isDirectory()) return;
    if (git !== undefined || (await readdir(root)).length !== 0)
      throw new Error(
        "engineering-home is occupied by another directory or worktree",
      );
    await this.#git(["init", "--quiet", "--initial-branch=main"]);
  }

  async #commit(realRoot: string, entry: KnowledgeRevision): Promise<void> {
    const relative = `projects/${entry.projectId}/knowledge/${entry.slug}.md`;
    const path = join(realRoot, relative);
    let parent = realRoot;
    for (const component of ["projects", entry.projectId, "knowledge"]) {
      parent = join(parent, component);
      if ((await existingPath(parent)) === undefined)
        await mkdir(parent, { mode: 0o700 });
      if (
        !(await lstat(parent)).isDirectory() ||
        (await realpath(parent)) !== parent
      )
        throw new Error("knowledge file parent escaped engineering-home");
    }
    const previous = await existingPath(path);
    if (previous !== undefined && !previous.isFile())
      throw new Error("knowledge page path is occupied");
    const markdownText = markdown(entry);
    if (
      previous === undefined ||
      (await readFile(path, "utf8")) !== markdownText
    ) {
      const temp = `${path}.${crypto.randomUUID()}.tmp`;
      try {
        await writeFile(temp, markdownText, { flag: "wx", mode: 0o600 });
        await rename(temp, path);
      } finally {
        await unlink(temp).catch(() => undefined);
      }
    }
    await this.#git(["add", "--", relative]);
    // A previous host can have committed the same version and died before acknowledging it.
    const changed =
      (await this.#git(
        ["diff", "--cached", "--quiet", "--", relative],
        [0, 1],
      )) === 1;
    if (changed)
      await this.#git([
        "commit",
        "--quiet",
        "--only",
        "-m",
        `Knowledge: ${entry.slug} v${entry.version}`,
        "--",
        relative,
      ]);
  }

  async #git(args: string[], accepted = [0]): Promise<number> {
    const { root } = this.#options;
    const environment = { ...process.env };
    for (const name of [
      "GIT_DIR",
      "GIT_COMMON_DIR",
      "GIT_WORK_TREE",
      "GIT_INDEX_FILE",
      "GIT_CONFIG_COUNT",
    ])
      delete environment[name];
    const child = Bun.spawn(
      [
        "git",
        "-c",
        "user.name=Engineering Workbench",
        "-c",
        "user.email=workbench@localhost",
        "-c",
        "commit.gpgsign=false",
        "-c",
        `core.hooksPath=${join(root, ".git", "workbench-no-hooks")}`,
        ...args,
      ],
      {
        cwd: root,
        env: environment,
        stdout: "ignore",
        stderr: "pipe",
        signal: AbortSignal.timeout(15_000),
      },
    );
    const [code, stderr] = await Promise.all([
      child.exited,
      new Response(child.stderr).text(),
    ]);
    if (!accepted.includes(code))
      throw new Error(
        `git ${args[0]} failed (${code}): ${stderr.trim().slice(0, 1_000)}`,
      );
    return code;
  }
}
