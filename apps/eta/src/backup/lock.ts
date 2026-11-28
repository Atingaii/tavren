import { chmodSync, lstatSync, mkdirSync, realpathSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { Database } from "bun:sqlite";

/** Bootstrap, maintenance and the running Host all take the same crash-released OS lock. */
export function acquireHostDataLock(dataDir: string): () => void {
  const requested = resolve(dataDir);
  const existing = lstatSync(requested, { throwIfNoEntry: false });
  const data = existing === undefined ? requested : realpathSync(requested);
  const parent = dirname(data);
  if (data === parent)
    throw new Error("the Host data directory cannot be a filesystem root");
  mkdirSync(parent, { recursive: true, mode: 0o700 });
  const path = join(
    realpathSync(parent),
    `.${basename(data)}.keeltrail-lock.sqlite`,
  );
  const previous = lstatSync(path, { throwIfNoEntry: false });
  if (previous !== undefined && !previous.isFile())
    throw new Error("the Host data lock path is not a regular file");
  const lock = new Database(path, { create: true });
  try {
    if (previous === undefined) chmodSync(path, 0o600);
    lock.exec("PRAGMA busy_timeout = 0");
    lock.exec("BEGIN IMMEDIATE");
  } catch (err) {
    lock.close();
    if ((err as { code?: unknown }).code === "SQLITE_BUSY")
      throw new Error(
        "this data directory is held by a running Host or maintenance operation",
      );
    throw err;
  }
  let held = true;
  return () => {
    if (!held) return;
    held = false;
    // Closing rolls back this otherwise empty transaction and releases the OS lock.
    lock.close();
  };
}
