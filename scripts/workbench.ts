import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { chmod, copyFile, mkdir, mkdtemp, rename, rm } from "node:fs/promises";
import { homedir } from "node:os";
import { delimiter, dirname, join, resolve } from "node:path";
import process from "node:process";
import { workspaceDataDir } from "../apps/eta/src/cli";

const root = resolve(import.meta.dir, "..");
const web = join(root, "apps", "client", "dist", "Tavren");
const cache = join(root, "node_modules", ".cache", "workbench-tools");
// Match the release version used by Eta's setup-nsh CI action.
const nativeShellVersion = "0.7.1";
const env = {
  ...process.env,
  ETA_DATA_DIR: workspaceDataDir(),
  ETA_HOST_BRAND: "tavren",
  ETA_RELEASES_URL: process.env.ETA_RELEASES_URL?.trim() || "Atingaii/tavren",
  PATH: [dirname(process.execPath), process.env.PATH]
    .filter(Boolean)
    .join(delimiter),
};

async function run(args: string[], overrides: Record<string, string> = {}) {
  const child = Bun.spawn(args, {
    cwd: root,
    env: { ...env, ...overrides },
    stdin: "inherit",
    stdout: "inherit",
    stderr: "inherit",
  });
  const stop = () => child.kill("SIGTERM");
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
  try {
    const code = await child.exited;
    if (code !== 0) throw new Error(`${args[0]} exited with status ${code}`);
  } finally {
    process.off("SIGINT", stop);
    process.off("SIGTERM", stop);
  }
}

function cachedNativeShell(directory: string): string | undefined {
  if (!existsSync(directory)) return undefined;
  const [bin] = new Bun.Glob("**/bin/nsh").scanSync({
    cwd: directory,
    absolute: true,
    onlyFiles: true,
  });
  return bin;
}

async function nativeShell(): Promise<string> {
  if (process.env.ETA_NSH?.trim()) return process.env.ETA_NSH.trim();
  const installed = Bun.which("nsh");
  if (installed) return installed;
  const directory = join(cache, `nsh-${nativeShellVersion}`);
  const cached = cachedNativeShell(directory);
  if (cached) return cached;
  const platform = process.platform === "darwin" ? "macos" : process.platform;
  const arch = process.arch === "x64" ? "x86_64" : process.arch;
  if (
    !["macos", "linux"].includes(platform) ||
    !["arm64", "x86_64"].includes(arch)
  ) {
    throw new Error(
      "Set ETA_NSH to a Native Shell 0.7.1 binary for this platform.",
    );
  }
  const name = `nsh-${platform}-${arch}.tar.gz`;
  const url = `https://github.com/longbridge/nsh/releases/download/v${nativeShellVersion}/${name}`;
  await mkdir(cache, { recursive: true });
  const temporary = await mkdtemp(join(cache, "nsh-download-"));
  try {
    const archive = join(temporary, name);
    const checksumFile = join(temporary, "sha256");
    await run([
      "curl",
      "-fLsS",
      "--retry",
      "3",
      "--output",
      checksumFile,
      `${url}.sha256`,
    ]);
    await run(["curl", "-fLsS", "--retry", "3", "--output", archive, url]);
    const expected = (await Bun.file(checksumFile).text())
      .trim()
      .split(/\s+/u)[0];
    const hash = createHash("sha256");
    for await (const bytes of Bun.file(archive).stream()) hash.update(bytes);
    if (hash.digest("hex") !== expected)
      throw new Error("Native Shell archive checksum does not match.");
    const extracted = join(temporary, "unpacked");
    await mkdir(extracted);
    await run(["tar", "-xzf", archive, "-C", extracted]);
    if (!cachedNativeShell(extracted))
      throw new Error("Native Shell archive has no bin/nsh.");
    try {
      await rename(extracted, directory);
    } catch (error) {
      if (!cachedNativeShell(directory)) throw error;
    }
    return cachedNativeShell(directory)!;
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
}

async function buildWeb(): Promise<void> {
  const nsh = await nativeShell();
  await run(
    [
      process.execPath,
      "run",
      "--cwd",
      "apps/client",
      "package:web",
      "--name",
      "Tavren",
    ],
    {
      ETA_NSH: nsh,
    },
  );
  if (!existsSync(join(web, "index.html")))
    throw new Error(`Web build is missing at ${web}.`);
}

async function packageHost(args: string[]): Promise<void> {
  if (!process.env.ETA_WEB_DIR?.trim()) await buildWeb();
  await run(
    [process.execPath, "run", "apps/eta/scripts/build-host.ts", ...args],
    {
      ETA_HOST_UPSTREAM: "Atingaii/tavren",
      ETA_WEB_DIR: process.env.ETA_WEB_DIR?.trim() || web,
    },
  );
}

async function installHost(flags: string[]): Promise<void> {
  if (process.platform !== "darwin" && process.platform !== "linux")
    throw new Error("Tavren service installation supports macOS and Linux.");

  const output = join(root, "apps", "eta", "out", "host");
  await packageHost([output]);
  const directory = join(homedir(), ".local", "bin");
  const target = join(directory, "tavren");
  await mkdir(directory, { recursive: true });
  const staging = await mkdtemp(join(directory, ".tavren-install-"));
  const old = join(staging, "previous");
  const staged = join(staging, "tavren");
  const replacing = existsSync(target);
  try {
    if (replacing) await copyFile(target, old);
    await copyFile(join(output, "tavren"), staged);
    await chmod(staged, 0o755);
    await run([staged, "--version"]);
    await rename(staged, target);
    try {
      await run([target, "install-service", ...flags]);
    } catch (error) {
      if (replacing) await rename(old, target);
      throw error;
    }
    console.log(`Installed ${target}`);
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
}

const [action, ...flags] = process.argv.slice(2);
switch (action) {
  case "build":
    await buildWeb();
    break;
  case "package":
    await packageHost(flags);
    break;
  case "install":
    await installHost(flags);
    break;
  case "start":
    if (!existsSync(join(web, "index.html"))) await buildWeb();
    console.log(`[workbench] data: ${env.ETA_DATA_DIR}`);
    await run([
      process.execPath,
      "run",
      "apps/eta/src/main.ts",
      "--web-dir",
      web,
      ...flags,
    ]);
    break;
  default:
    console.error(
      "Usage: bun scripts/workbench.ts build | start [host flags] | package [output directory] | install [host flags]",
    );
    process.exitCode = 2;
}
