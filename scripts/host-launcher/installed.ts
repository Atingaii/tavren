/**
 * The host the app runs, and the one it does not.
 *
 * The app and its host have versions of their own. The app carries no host: the first time it
 * runs one here it downloads it into the workspace's desktop/host directory and runs it from there
 * from then on. That file is the one the host's upgrade replaces, keeping the build before it
 * beside it (`apps/daemon/src/swap.ts`). Nothing in the app's bundle changes,
 * which a signature would not survive, and a newer app leaves the host alone: the host is updated
 * from Settings.
 *
 * A host already serving the workspace data directory is opened
 * rather than joined by a second one over the same database; it is not this app's to restart or
 * upgrade.
 */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import process from "node:process";

/** A host to open: where it answers and the token it wants, empty when it has none. */
export interface RemoteTarget {
  address: string;
  token: string;
}

/**
 * The live host recorded in a workspace's running-host.json. A desktop app checks this before
 * installing anything so it can open the same service using its configured access.
 */
export async function recordedHost(
  dataDir: string,
): Promise<RemoteTarget | undefined> {
  let record: {
    pid: number;
    hostname: string;
    port: number;
    tokenFile: string | null;
  };
  try {
    record = JSON.parse(
      await readFile(join(dataDir, "running-host.json"), "utf8"),
    ) as typeof record;
    process.kill(record.pid, 0);
  } catch {
    return undefined;
  }
  let host = record.hostname;
  if (host === "0.0.0.0") host = "127.0.0.1";
  if (host === "::") host = "::1";
  if (host.includes(":")) host = `[${host}]`;
  const address = `http://${host}:${String(record.port)}`;
  const up = await fetch(`${address}/up`, {
    signal: AbortSignal.timeout(3000),
  }).then(
    (answer) => answer.ok,
    () => false,
  );
  if (!up) return undefined;
  const token =
    record.tokenFile === null
      ? ""
      : (await readFile(record.tokenFile, "utf8").catch(() => "")).trim();
  return { address, token };
}
