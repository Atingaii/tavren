/**
 * Where a task's executor works, made on the project's own machine.
 *
 * Both are one shell script run through the machine's transport, so the primary does it in its own
 * shell and a daemon does it over the link, with the same text. A task in `worktree` mode works in
 * a git worktree of the project's repository, on the branch `eta/task-<number>`, which starts at
 * the commit the project's checkout is on. The worktree lives outside the project's directory, in
 * the machine's own eta data (`<data dir>/worktrees/<project id>/task-<number>` on the primary,
 * `~/.eta/worktrees/...` on a daemon's machine): the project's `git status` stays clean, the path
 * is a function of the task (so a rerun finds its way back to the same files), and it
 * stays while the task is open, since it holds the work that is being reviewed; a finished,
 * archived or deleted task's clean worktree is removed (`removeWorktree`). A task in `local` mode works in the
 * project's directory itself.
 */
import type { TaskWorkspaceMode } from "@eta/client-contracts";
import type { SshTransport } from "@eta/ssh";
import type { ConversationStore } from "../conversations/store";
import type { MachineRecord, MachineStore } from "../machines/store";
import type { ProjectStore } from "../projects/store";
import type { WorkspaceChoice } from "./tools";
import { execFile } from "node:child_process";
import { lstat, mkdir, realpath } from "node:fs/promises";
import { dirname, join, normalize } from "node:path";
import process from "node:process";
import { promisify } from "node:util";
import { shellQuote } from "@eta/ssh";

const TIMEOUT_MS = 60_000;

/** The branch of a task's worktree. */
const branchOf = (number: number): string => `eta/task-${number}`;
const runGit = promisify(execFile);

/** Whether a directory is inside a git work tree. A machine that cannot be asked says so. */
async function isGitRepo(
  transport: SshTransport,
  path: string,
): Promise<boolean> {
  const result = await transport.run(
    `cd ${shellQuote(path)} 2>/dev/null && git rev-parse --is-inside-work-tree >/dev/null 2>&1`,
    { timeoutMs: 15_000 },
  );
  if (result.code === 127 || result.timedOut === true)
    throw new Error(result.stderr.trim() || "the machine did not answer");
  return result.code === 0;
}

/**
 * Take a task's worktree away once the task is finished, archived or deleted. Only a clean one
 * goes: uncommitted work is left where it is, and the branch always stays (it holds the commits,
 * and a task brought back makes its worktree again from it). Says what it did.
 */
export async function removeWorktree(
  transport: SshTransport,
  input: { projectPath: string; path: string; branch?: string | undefined },
): Promise<"removed" | "kept" | "absent"> {
  const script = [
    `wt=${shellQuote(input.path)}`,
    `[ -d "$wt" ] || { echo absent; exit 0; }`,
    `cd ${shellQuote(input.projectPath)} 2>/dev/null || { echo absent; exit 0; }`,
    ...(input.branch === undefined
      ? []
      : [
          `actual=$(git -C "$wt" symbolic-ref --quiet HEAD 2>/dev/null) || { echo kept; exit 0; }`,
          `[ "$actual" = ${shellQuote(`refs/heads/${input.branch}`)} ] || { echo kept; exit 0; }`,
        ]),
    `if [ -n "$(git -C "$wt" status --porcelain 2>/dev/null)" ]; then echo kept; exit 0; fi`,
    `git worktree remove "$wt" >&2 || exit 5`,
    `echo removed`,
  ].join("\n");
  const result = await transport.run(script, { timeoutMs: TIMEOUT_MS });
  if (result.code !== 0)
    throw new Error(
      result.stderr.trim() ||
        `could not remove the worktree (exit ${result.code})`,
    );
  const said = result.stdout.trim();
  return said === "removed" || said === "kept" ? said : "absent";
}

export interface Worktree {
  /** The worktree's root: the path the task shows and the next run finds. */
  path: string;
  /** Where the session works: the worktree's root, or the same subdirectory the project is in. */
  cwd: string;
  branch: string;
}

/**
 * Make the worktree of a task, or find the one an earlier run made. `root` is a shell word for the
 * eta data directory of the machine: `"$HOME/.eta"`, since that is where it always is.
 */
export async function prepareWorktree(
  transport: SshTransport,
  input: {
    projectPath: string;
    projectId: string;
    number: number;
    root: string;
    existingOnly?: boolean;
    /** The current task-owned branch, if this task has been reopened. */
    branch?: string | undefined;
    /**
     * The branch or commit the worktree starts at, as the task named it (`#N` already resolved
     * to `eta/task-<N>`). Absent is the project checkout's HEAD, which is where a worktree has
     * always started.
     */
    base?: string | null | undefined;
  },
): Promise<Worktree> {
  const branch = input.branch ?? branchOf(input.number);
  const base = input.base?.trim();
  const script = [
    `cd ${shellQuote(input.projectPath)} || { echo ${shellQuote(`no such directory: ${input.projectPath}`)} >&2; exit 2; }`,
    `git rev-parse --is-inside-work-tree >/dev/null 2>&1 || { echo ${shellQuote(`${input.projectPath} is not a git repository, so its tasks can only run in local mode`)} >&2; exit 3; }`,
    `prefix=$(git rev-parse --show-prefix)`,
    `wt=${input.root}/worktrees/${shellQuote(input.projectId)}/task-${input.number}`,
    ...(input.existingOnly === true
      ? [
          `expected=${shellQuote(branch)}`,
          `actual=$(git -C "$wt" symbolic-ref --short HEAD 2>/dev/null)`,
          `[ "$actual" = "$expected" ] || { echo "the task's previous worktree or branch is unavailable" >&2; exit 5; }`,
        ]
      : [
          `if [ ! -d "$wt" ]; then`,
          `  mkdir -p "$(dirname "$wt")" || exit 4`,
          `  if git show-ref --verify --quiet ${shellQuote(`refs/heads/${branch}`)}; then`,
          `    git worktree add "$wt" ${shellQuote(branch)} >&2 || exit 5`,
          `  else`,
          // The path comes before the base: after `-b <branch> <path> <base>`, with the path last,
          // git takes the path for a commit-ish ("invalid reference").
          `    git worktree add -b ${shellQuote(branch)} "$wt"${base === undefined || base === "" ? "" : ` ${shellQuote(base)}`} >&2 || exit 5`,
          `  fi`,
          `fi`,
        ]),
    `printf '%s\\n%s' "$wt" "$prefix"`,
  ].join("\n");
  const result = await transport.run(script, { timeoutMs: TIMEOUT_MS });
  if (result.code !== 0) {
    throw new Error(
      result.stderr.trim() ||
        `could not make the worktree (exit ${result.code})`,
    );
  }
  const [path = "", prefix = ""] = result.stdout.split("\n");
  if (path === "") throw new Error("the worktree has no path");
  const inside = prefix.replace(/\/$/, "");
  // Git Bash reports drive paths with forward slashes. The primary's task rows and the Node
  // process use native Windows separators; a daemon keeps its own POSIX form.
  const nativePath =
    transport.overSsh === false && process.platform === "win32"
      ? path.replaceAll("/", "\\")
      : path;
  return {
    path: nativePath,
    cwd: inside === "" ? nativePath : `${nativePath}/${inside}`,
    branch,
  };
}

export interface ReopenWorkspaceInput {
  dataDir: string;
  projectId: string;
  projectPath: string;
  taskNumber: number;
  path: string;
  /** Literal prior session cwd. */
  cwd: string;
  previousBranch: string;
  previousSha: string | null;
  baseSha: string;
  /** The full base was checked against project HEAD before this persisted operation. */
  approvedBase?: boolean;
  branch: string;
}

interface ReopenWorkspaceCheck {
  previousSha: string;
  tree: "missing" | "previous" | "reopened";
  branchExists: boolean;
}

async function gitAt(cwd: string, ...args: string[]): Promise<string> {
  return (
    await runGit(
      "git",
      [
        "--no-optional-locks",
        "--no-replace-objects",
        "-c",
        `core.hooksPath=${process.platform === "win32" ? "NUL" : "/dev/null"}`,
        ...args,
      ],
      { cwd, encoding: "utf8", timeout: TIMEOUT_MS },
    )
  ).stdout.replace(/\r?\n$/u, "");
}

export async function currentRepositoryHead(path: string): Promise<string> {
  return await gitAt(path, "rev-parse", "--verify", "HEAD^{commit}");
}

async function directoryAt(path: string): Promise<boolean> {
  try {
    const info = await lstat(path);
    if (!info.isDirectory() || info.isSymbolicLink())
      throw new Error("the task worktree path or its parent has been replaced");
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw error;
  }
}

const taskBranch = (number: number, branch: string): boolean =>
  branch === branchOf(number) ||
  (branch.startsWith(`${branchOf(number)}-reopen-`) &&
    /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/u.test(
      branch.slice(`${branchOf(number)}-reopen-`.length),
    ));

async function branchHead(
  projectPath: string,
  branch: string,
): Promise<string | null> {
  try {
    return await gitAt(
      projectPath,
      "rev-parse",
      "--verify",
      "--quiet",
      `refs/heads/${branch}`,
    );
  } catch (error) {
    if ((error as { code?: unknown }).code === 1) return null;
    throw error;
  }
}

/** Read-only preflight, repeated after an interrupted Git preparation. */
export async function inspectReopenWorkspace(
  input: ReopenWorkspaceInput,
): Promise<ReopenWorkspaceCheck> {
  const name = `task-${input.taskNumber}`;
  const root = join(input.dataDir, "worktrees");
  const projectDir = join(root, input.projectId);
  const expectedPath = join(projectDir, name);
  if (
    normalize(input.path) !== normalize(expectedPath) ||
    !taskBranch(input.taskNumber, input.previousBranch) ||
    !taskBranch(input.taskNumber, input.branch) ||
    input.branch === input.previousBranch
  )
    throw new Error("the task does not have its original task-owned worktree");
  const reference =
    input.approvedBase === true ? `${input.baseSha}^{commit}` : "HEAD";
  if (
    (await gitAt(input.projectPath, "rev-parse", "--verify", reference).catch(
      () => "",
    )) !== input.baseSha
  )
    throw new Error(
      input.approvedBase === true
        ? "the recorded base commit is unavailable in the project's Git repository"
        : "the requested base SHA is not the project's current HEAD",
    );
  const prefix = (
    await gitAt(input.projectPath, "rev-parse", "--show-prefix")
  ).replace(/\/$/u, "");
  const expectedCwd = prefix ? join(expectedPath, prefix) : expectedPath;
  if (normalize(input.cwd) !== normalize(expectedCwd))
    throw new Error(
      "the original task session's working directory has changed",
    );
  if (
    prefix &&
    (await gitAt(
      input.projectPath,
      "cat-file",
      "-t",
      `${input.baseSha}:${prefix}`,
    ).catch(() => "")) !== "tree"
  )
    throw new Error(
      "the prior working subdirectory is absent from the requested base commit",
    );
  await directoryAt(root);
  await directoryAt(projectDir);
  const exists = await directoryAt(expectedPath);
  const realRoot = await realpath(input.dataDir);
  const directPath = join(realRoot, "worktrees", input.projectId, name);
  const worktrees = (
    await gitAt(input.projectPath, "worktree", "list", "--porcelain", "-z")
  ).split("\0\0");
  const registered = worktrees
    .map((entry) => entry.split("\0"))
    .find(
      ([path]) =>
        path === `worktree ${directPath}` ||
        path === `worktree ${expectedPath}`,
    );
  const previousSha = await branchHead(input.projectPath, input.previousBranch);
  if (
    previousSha === null ||
    (input.previousSha !== null && previousSha !== input.previousSha)
  )
    throw new Error(
      "the historical worktree branch no longer matches its recorded commit",
    );
  const next = await branchHead(input.projectPath, input.branch);
  if (next !== null && next !== input.baseSha)
    throw new Error("the reserved reopen branch has changed since preparation");
  if (!exists) {
    if (registered !== undefined)
      throw new Error(
        "the missing worktree still has a Git registration at this path",
      );
    return { previousSha, tree: "missing", branchExists: next !== null };
  }
  const rootOfTree = await gitAt(
    expectedPath,
    "rev-parse",
    "--show-toplevel",
  ).catch(() => "");
  if (
    !rootOfTree ||
    (await realpath(rootOfTree)) !== (await realpath(expectedPath)) ||
    registered === undefined
  )
    throw new Error("the task worktree path belongs to a different checkout");
  const ref = await gitAt(expectedPath, "symbolic-ref", "HEAD").catch(() => "");
  const newRef = `refs/heads/${input.branch}`;
  const oldRef = `refs/heads/${input.previousBranch}`;
  if (
    (ref !== oldRef && ref !== newRef) ||
    !registered.includes(`branch ${ref}`)
  )
    throw new Error("the task worktree is on a different branch");
  if (
    await gitAt(
      expectedPath,
      "status",
      "--porcelain=v1",
      "--untracked-files=all",
    )
  )
    throw new Error("the task worktree has uncommitted changes");
  return {
    previousSha,
    tree: ref === newRef ? "reopened" : "previous",
    branchExists: next !== null,
  };
}

/** Switch an owned clean tree or re-add it at its original path, preserving the old ref. */
export async function prepareReopenedWorktree(
  input: ReopenWorkspaceInput,
): Promise<void> {
  const state = await inspectReopenWorkspace(input);
  if (state.tree === "reopened") return;
  const path = normalize(input.path);
  if (state.tree === "missing") {
    await mkdir(dirname(path), { recursive: true });
    if (state.branchExists)
      await gitAt(input.projectPath, "worktree", "add", path, input.branch);
    else
      await gitAt(
        input.projectPath,
        "worktree",
        "add",
        "-b",
        input.branch,
        path,
        input.baseSha,
      );
  } else {
    const args = state.branchExists
      ? [input.branch]
      : ["-c", input.branch, input.baseSha];
    await gitAt(path, "switch", "--no-overwrite-ignore", ...args);
  }
  const prepared = await inspectReopenWorkspace(input);
  if (prepared.tree !== "reopened" || !(await directoryAt(input.cwd)))
    throw new Error("could not verify the reopened task worktree");
}

/**
 * The workspace of a task proposed in a conversation: what the agent asked for, or, when it did
 * not say, a worktree for a project that is a git repository and the directory itself for one
 * that is not. A worktree in a project with no repository is refused, so the agent hears it when
 * it proposes the task and not when the run fails. A machine that cannot be asked (it is away)
 * does not keep a task from being proposed: the choice stands, and the run says what is wrong.
 */
export function workspaceChooser(deps: {
  conversations: ConversationStore;
  projects: ProjectStore;
  machines: MachineStore;
  transport: (machine: MachineRecord) => SshTransport;
}): WorkspaceChoice {
  return async (
    conversationId: string,
    requested: TaskWorkspaceMode | undefined,
  ) => {
    const conversation = deps.conversations.get(conversationId);
    const project =
      conversation === undefined
        ? undefined
        : deps.projects.get(conversation.projectId);
    const machine =
      project === undefined ? undefined : deps.machines.get(project.machineId);
    if (project === undefined || machine === undefined)
      throw new Error("this conversation's project is gone");
    let git: boolean | undefined;
    try {
      git = await isGitRepo(deps.transport(machine), project.path);
    } catch {
      git = undefined;
    }
    if (requested === "worktree" && git === false)
      throw new Error(
        `${project.path} is not a git repository, so the task can only run in local mode (the project directory)`,
      );
    return requested ?? (git === false ? "local" : "worktree");
  };
}
