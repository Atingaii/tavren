import type { BackupEntry } from "./files";
import {
  chmod,
  lstat,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import process from "node:process";
import { isDeepStrictEqual } from "node:util";
import { Database } from "bun:sqlite";
import { databasePath } from "../db";
import { beneath, copyTree, scanTree } from "./files";
import { acquireHostDataLock } from "./lock";

export { acquireHostDataLock } from "./lock";

const MANIFEST = "keeltrail-backup.json";
const HOST = "host";
const NATIVE = "native";
const DATABASE = "eta.sqlite";
const RUNNING = "running-host.json";
const TRANSIENT = new Set([
  DATABASE,
  `${DATABASE}-wal`,
  `${DATABASE}-shm`,
  `${DATABASE}-journal`,
  RUNNING,
  "run",
  "backups",
]);
const RESTORE_TRANSIENT = new Set(
  [...TRANSIENT].filter((name) => name !== DATABASE),
);

interface NativeSessionSource {
  name: string;
  /** User-approved directory of native session data. This is never discovered automatically. */
  path: string;
}

export interface BackupWorkbenchOptions {
  dataDir: string;
  destination: string;
  nativeSources?: readonly NativeSessionSource[] | undefined;
}

export interface RestoreWorkbenchOptions {
  dataDir: string;
  source: string;
}

export interface RestoreNativeSessionsOptions {
  source: string;
  name: string;
  destination: string;
}

export interface BackupManifest {
  format: 1;
  createdAt: string;
  /** The original Host path, needed to interpret task worktrees and cwd-bound native sessions. */
  originalDataDir: string;
  nativeSources: string[];
  entries: BackupEntry[];
}

async function statIfPresent(path: string) {
  try {
    return await lstat(path);
  } catch (error) {
    if ((error as { code?: unknown }).code === "ENOENT") return undefined;
    throw error;
  }
}

async function directory(path: string, purpose: string): Promise<string> {
  const absolute = resolve(path);
  if (!(await statIfPresent(absolute))?.isDirectory())
    throw new Error(`${purpose} is not a real directory: ${absolute}`);
  return await realpath(absolute);
}

async function targetOf(requested: string): Promise<string> {
  const destination = resolve(requested);
  const parent = dirname(destination);
  if (parent === destination)
    throw new Error("the destination cannot be a filesystem root");
  return join(await realpath(parent), basename(destination));
}

function separate(source: string, target: string): void {
  if (beneath(source, target) || beneath(target, source))
    throw new Error("backup source and destination must be separate trees");
}

async function emptyTarget(destination: string): Promise<void> {
  const existing = await statIfPresent(destination);
  if (existing === undefined) return;
  if (!existing.isDirectory() || (await readdir(destination)).length > 0)
    throw new Error(
      `refusing to replace an existing file, link, or nonempty directory: ${destination}`,
    );
}

function positivePid(record: unknown): number | undefined {
  if (record === null || typeof record !== "object") return undefined;
  const pid = (record as { pid?: unknown }).pid;
  return typeof pid === "number" && Number.isSafeInteger(pid) && pid > 0
    ? pid
    : undefined;
}

/** Older CLI Hosts write a PID record but do not share the maintenance lock yet. */
async function stopped(dataDir: string): Promise<void> {
  const directory = await statIfPresent(dataDir);
  if (directory === undefined) return;
  if (!directory.isDirectory())
    throw new Error("the Host data location is not a real directory");
  const path = join(dataDir, RUNNING);
  const marker = await statIfPresent(path);
  if (marker === undefined) return;
  if (!marker.isFile())
    throw new Error("the running Host marker is not a regular file");
  const record: unknown = JSON.parse(await readFile(path, "utf8"));
  const pid = positivePid(record);
  if (pid === undefined)
    throw new Error("could not verify the running Host marker");
  try {
    process.kill(pid, 0);
  } catch (error) {
    if ((error as { code?: unknown }).code === "ESRCH") return;
    if ((error as { code?: unknown }).code !== "EPERM") throw error;
  }
  throw new Error(
    "stop the running Host before backing up or restoring its data directory",
  );
}

function nameOf(raw: string): string {
  if (!/^[a-z0-9][a-z0-9-]{0,31}$/u.test(raw))
    throw new Error(
      "native session snapshot names must contain lowercase letters, numbers or hyphens",
    );
  return raw;
}

function nativeSessionFile(path: string): void {
  // An opt-in session directory is in scope. Native account configuration and key files are not.
  const name = path.split("/").at(-1)!;
  if (
    /^\.?(?:auth|credentials?|secrets?|oauth|tokens?|env)(?:[-_.]|$)|\.(?:key|pem)$/iu.test(
      name,
    ) ||
    /^(?:config|settings)\.(?:toml|json|ya?ml)$/iu.test(name)
  )
    throw new Error(
      `native session backup contains an account or secret file: ${path}`,
    );
}

function verifyDatabase(path: string): void {
  const db = new Database(path, { readonly: true });
  try {
    const check = db
      .query<{ integrity_check: string }, []>("PRAGMA integrity_check")
      .all();
    if (check.length !== 1 || check[0]?.integrity_check !== "ok")
      throw new Error("the SQLite snapshot failed its integrity check");
  } finally {
    db.close();
  }
}

async function snapshotDatabase(source: string, dest: string): Promise<void> {
  const file = databasePath(source);
  if (!(await statIfPresent(file))?.isFile())
    throw new Error("the Host data directory has no regular SQLite database");
  for (const suffix of ["-wal", "-shm", "-journal"]) {
    const companion = await statIfPresent(`${file}${suffix}`);
    if (companion !== undefined && !companion.isFile())
      throw new Error("a live SQLite companion is not a regular file");
  }
  const db = new Database(file, { readonly: true });
  try {
    db.exec("PRAGMA busy_timeout = 2000");
    db.query("VACUUM INTO ?").run(dest);
  } finally {
    db.close();
  }
  await chmod(dest, 0o600);
  verifyDatabase(dest);
}

function entryOf(value: unknown): value is BackupEntry {
  if (value === null || typeof value !== "object") return false;
  const entry = value as Record<string, unknown>;
  if (
    typeof entry.path !== "string" ||
    entry.path
      .split("/")
      .some((segment) => segment === "" || segment === "." || segment === "..")
  )
    return false;
  switch (entry.kind) {
    case "directory":
      return true;
    case "link":
      return typeof entry.target === "string";
    case "file":
      return (
        typeof entry.size === "number" &&
        Number.isSafeInteger(entry.size) &&
        entry.size >= 0 &&
        typeof entry.sha256 === "string" &&
        /^[\da-f]{64}$/u.test(entry.sha256) &&
        typeof entry.executable === "boolean"
      );
    default:
      return false;
  }
}

async function readManifest(source: string): Promise<BackupManifest> {
  const path = join(source, MANIFEST);
  if (!(await statIfPresent(path))?.isFile())
    throw new Error("the directory has no Tavren backup manifest");
  const json: unknown = JSON.parse(await readFile(path, "utf8"));
  if (json === null || typeof json !== "object")
    throw new Error("invalid backup manifest");
  const manifest = json as Partial<BackupManifest>;
  if (
    manifest.format !== 1 ||
    typeof manifest.createdAt !== "string" ||
    typeof manifest.originalDataDir !== "string" ||
    !Array.isArray(manifest.nativeSources) ||
    !manifest.nativeSources.every(
      (name) => typeof name === "string" && nameOf(name) === name,
    ) ||
    new Set(manifest.nativeSources).size !== manifest.nativeSources.length ||
    !Array.isArray(manifest.entries) ||
    !manifest.entries.every(entryOf) ||
    new Set(manifest.entries.map((entry) => entry.path)).size !==
      manifest.entries.length
  )
    throw new Error("invalid or unsupported Tavren backup manifest");
  return manifest as BackupManifest;
}

async function verifyTree(
  path: string,
  prefix: string,
  manifest: BackupManifest,
): Promise<void> {
  const expected = manifest.entries.filter(
    (entry) => entry.path === prefix || entry.path.startsWith(`${prefix}/`),
  );
  if (!isDeepStrictEqual(expected, await scanTree(path, prefix)))
    throw new Error(`backup checksum verification failed for ${prefix}`);
}

/** Single same-filesystem rename. The original destination must still be unoccupied. */
async function publish(stage: string, destination: string): Promise<void> {
  await emptyTarget(destination);
  await rename(stage, destination);
}

export async function backupWorkbench(
  options: BackupWorkbenchOptions,
): Promise<BackupManifest> {
  const data = await directory(options.dataDir, "Host data");
  const destination = await targetOf(options.destination);
  separate(data, destination);
  const native = new Map<string, string>();
  for (const requested of options.nativeSources ?? []) {
    const name = nameOf(requested.name);
    if (native.has(name))
      throw new Error(`duplicate native session snapshot: ${name}`);
    const path = await directory(requested.path, "native session source");
    separate(path, destination);
    native.set(name, path);
  }
  const release = acquireHostDataLock(options.dataDir);
  let stage: string | undefined;
  try {
    await stopped(data);
    await emptyTarget(destination);
    stage = await mkdtemp(join(dirname(destination), ".keeltrail-backup-"));
    const host = join(stage, HOST);
    await copyTree(data, host, { skipTop: TRANSIENT });
    await snapshotDatabase(data, join(host, DATABASE));
    const manifest: BackupManifest = {
      format: 1,
      createdAt: new Date().toISOString(),
      originalDataDir: resolve(options.dataDir),
      nativeSources: [...native.keys()].sort(),
      entries: await scanTree(host, HOST),
    };
    if (native.size > 0) await mkdir(join(stage, NATIVE), { mode: 0o700 });
    for (const name of manifest.nativeSources) {
      const path = join(stage, NATIVE, name);
      await copyTree(native.get(name)!, path, {
        validateName: nativeSessionFile,
      });
      manifest.entries.push(...(await scanTree(path, `${NATIVE}/${name}`)));
    }
    await writeFile(
      join(stage, MANIFEST),
      `${JSON.stringify(manifest, null, 2)}\n`,
      { mode: 0o600, flag: "wx" },
    );
    await stopped(data);
    await publish(stage, destination);
    return manifest;
  } finally {
    try {
      if (stage !== undefined)
        await rm(stage, { recursive: true, force: true });
    } finally {
      release();
    }
  }
}

/** Publish only the verified Host payload. External native trees have their own explicit restore. */
export async function restoreWorkbench(
  options: RestoreWorkbenchOptions,
): Promise<BackupManifest> {
  const source = await directory(options.source, "backup");
  const prior = await statIfPresent(resolve(options.dataDir));
  if (prior !== undefined && !prior.isDirectory())
    throw new Error("the Host restore destination is not a real directory");
  const release = acquireHostDataLock(options.dataDir);
  let stage: string | undefined;
  try {
    const destination = await targetOf(options.dataDir);
    separate(source, destination);
    await stopped(destination);
    await emptyTarget(destination);
    const manifest = await readManifest(source);
    const data = await directory(join(source, HOST), "Host backup payload");
    stage = await mkdtemp(join(dirname(destination), ".keeltrail-restore-"));
    const payload = join(stage, HOST);
    await copyTree(data, payload, {
      validateName: (name) => {
        if (RESTORE_TRANSIENT.has(name))
          throw new Error(
            `backup contains a running-state or SQLite sidecar file: ${name}`,
          );
      },
    });
    await verifyTree(payload, HOST, manifest);
    if (!(await statIfPresent(join(payload, DATABASE)))?.isFile())
      throw new Error("backup is missing its regular SQLite snapshot");
    verifyDatabase(join(payload, DATABASE));
    await stopped(destination);
    await publish(payload, destination);
    return manifest;
  } finally {
    try {
      if (stage !== undefined)
        await rm(stage, { recursive: true, force: true });
    } finally {
      release();
    }
  }
}

export async function restoreNativeSessions(
  options: RestoreNativeSessionsOptions,
): Promise<BackupManifest> {
  const name = nameOf(options.name);
  const source = await directory(options.source, "backup");
  const destination = await targetOf(options.destination);
  separate(source, destination);
  await emptyTarget(destination);
  const manifest = await readManifest(source);
  if (!manifest.nativeSources.includes(name))
    throw new Error(`no such native session snapshot: ${name}`);
  const root = await directory(join(source, NATIVE), "native backup payload");
  const data = await directory(join(root, name), "native session snapshot");
  const stage = await mkdtemp(join(dirname(destination), ".keeltrail-native-"));
  try {
    const payload = join(stage, name);
    await copyTree(data, payload, { validateName: nativeSessionFile });
    await verifyTree(payload, `${NATIVE}/${name}`, manifest);
    await publish(payload, destination);
    return manifest;
  } finally {
    await rm(stage, { recursive: true, force: true });
  }
}
