import type { Dirent } from "node:fs";
import { createHash } from "node:crypto";
import { constants, createWriteStream } from "node:fs";
import {
  lstat,
  mkdir,
  open,
  readdir,
  readlink,
  realpath,
  symlink,
} from "node:fs/promises";
import { isAbsolute, join, relative, resolve, sep, win32 } from "node:path";
import { pipeline } from "node:stream/promises";

export type BackupEntry =
  | { path: string; kind: "directory" }
  | { path: string; kind: "link"; target: string }
  | {
      path: string;
      kind: "file";
      size: number;
      sha256: string;
      executable: boolean;
    };

/** True for the directory itself and descendants, using actual absolute paths at call sites. */
export function beneath(root: string, path: string): boolean {
  const inside = relative(root, path);
  return (
    inside === "" ||
    (inside !== ".." && !inside.startsWith(`..${sep}`) && !isAbsolute(inside))
  );
}

async function localLink(
  directory: string,
  path: string,
  parent: string,
): Promise<string> {
  const target = await readlink(path);
  if (
    isAbsolute(target) ||
    win32.isAbsolute(target) ||
    !beneath(directory, resolve(parent, target))
  )
    throw new Error(`symlink escapes its backup tree: ${path}`);
  const canonical = await realpath(path).catch(() => undefined);
  if (canonical === undefined || !beneath(directory, canonical))
    throw new Error(`symlink is broken or escapes its backup tree: ${path}`);
  return target;
}

type Visit = (
  entry: Dirent,
  path: string,
  relativePath: string,
  parent: string,
) => Promise<void>;

async function walk(
  dir: string,
  prefix: string,
  visit: Visit,
  skipTop: ReadonlySet<string> = new Set(),
): Promise<void> {
  const names = await readdir(dir, { withFileTypes: true });
  names.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  for (const entry of names) {
    if (skipTop.has(entry.name)) continue;
    const path = join(dir, entry.name);
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    await visit(entry, path, rel, dir);
    if (entry.isDirectory()) await walk(path, rel, visit);
  }
}

async function regularFile(path: string) {
  const file = await open(
    path,
    constants.O_RDONLY |
      (constants.O_NOFOLLOW ?? 0) |
      (constants.O_NONBLOCK ?? 0),
  );
  try {
    const stats = await file.stat();
    if (!stats.isFile()) throw new Error(`expected a regular file: ${path}`);
    return { file, stats };
  } catch (error) {
    await file.close();
    throw error;
  }
}

/** Copy bytes into a private staging tree. Links remain links and never supply file bytes. */
export async function copyTree(
  source: string,
  destination: string,
  options: {
    skipTop?: ReadonlySet<string>;
    validateName?: (path: string) => void;
  } = {},
): Promise<void> {
  const canonical = await realpath(source);
  await mkdir(destination, { mode: 0o700 });
  await walk(
    canonical,
    "",
    async (entry, path, rel, parent) => {
      options.validateName?.(rel);
      const target = join(destination, rel);
      if (entry.isDirectory()) {
        const item = await lstat(path);
        if (!item.isDirectory())
          throw new Error(`directory changed during backup: ${path}`);
        await mkdir(target, { mode: 0o700 });
      } else if (entry.isSymbolicLink()) {
        await symlink(await localLink(canonical, path, parent), target);
      } else if (entry.isFile()) {
        const { file, stats } = await regularFile(path);
        try {
          const mode = 0o600 | (stats.mode & 0o100);
          await pipeline(
            file.createReadStream({ autoClose: false }),
            createWriteStream(target, { flags: "wx", mode }),
          );
          const after = await file.stat();
          if (
            after.size !== stats.size ||
            after.mtimeMs !== stats.mtimeMs ||
            after.ctimeMs !== stats.ctimeMs
          )
            throw new Error(`file changed during backup: ${path}`);
        } finally {
          await file.close();
        }
      } else {
        throw new Error(`cannot back up a special file: ${path}`);
      }
    },
    options.skipTop,
  );
}

/** Checksum a complete payload independently, including empty directories and link targets. */
export async function scanTree(
  root: string,
  label: string,
): Promise<BackupEntry[]> {
  const directory = await lstat(root);
  if (!directory.isDirectory())
    throw new Error(`backup payload is not a directory: ${label}`);
  const canonical = await realpath(root);
  const entries: BackupEntry[] = [{ path: label, kind: "directory" }];
  await walk(canonical, label, async (entry, path, rel, parent) => {
    if (entry.isDirectory()) {
      entries.push({ path: rel, kind: "directory" });
    } else if (entry.isSymbolicLink()) {
      entries.push({
        path: rel,
        kind: "link",
        target: await localLink(canonical, path, parent),
      });
    } else if (entry.isFile()) {
      const { file, stats } = await regularFile(path);
      try {
        const hash = createHash("sha256");
        for await (const chunk of file.createReadStream({ autoClose: false }))
          hash.update(chunk);
        entries.push({
          path: rel,
          kind: "file",
          size: stats.size,
          sha256: hash.digest("hex"),
          executable: (stats.mode & 0o100) !== 0,
        });
      } finally {
        await file.close();
      }
    } else {
      throw new Error(`backup contains a special file at ${rel}`);
    }
  });
  return entries;
}
