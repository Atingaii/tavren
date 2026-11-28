/**
 * The host's command line as words: the flags of a run and what `--help` says about them.
 *
 * Apart from `main.ts` because `eta-host upgrade` reads the same flags out of an installed service
 * to know which port to ask.
 */
import type { ParseArgsConfig } from "node:util";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import process from "node:process";
import { hostProgram as program, tavren } from "./brand";

export function workspaceDataDir(
  home = homedir(),
  env: NodeJS.ProcessEnv = process.env,
): string {
  const configured = env.ETA_DATA_DIR?.trim();
  if (configured) return resolve(configured);
  const share = env.XDG_DATA_HOME?.trim() || join(home, ".local", "share");
  const directory = resolve(share, "tavren");
  const previous = resolve(share, "keeltrail");
  // Adopt the previous workspace in place. A deployment can move it with ETA_DATA_DIR.
  return !existsSync(directory) && existsSync(join(previous, "eta.sqlite"))
    ? previous
    : directory;
}

export function hostDataDir(): string {
  return tavren
    ? workspaceDataDir()
    : resolve(process.env.ETA_DATA_DIR?.trim() || join(homedir(), ".eta"));
}

/** The flags of a run, and of `install-service`, which keeps them for its runs. */
export const RUN_OPTIONS = {
  port: { type: "string", default: "8787" },
  host: { type: "string", default: "127.0.0.1" },
  "web-dir": { type: "string" },
  "token-file": { type: "string" },
  "allow-origin": { type: "string", multiple: true },
  "memory-url": { type: "string" },
  "public-url": { type: "string" },
  "no-llm": { type: "boolean", default: false },
  // Gone with the GitHub connection, still accepted: an older desktop app or an installed service
  // may pass them, and the parser would refuse to start. Not in the usage.
  github: { type: "boolean", default: false },
  "no-github": { type: "boolean", default: false },
  // web_fetch and web_search are on; the search runs on the host's own SearXNG unless given one.
  "no-web": { type: "boolean", default: false },
  "searxng-url": { type: "string" },
  version: { type: "boolean", default: false },
  // With --version: the build as JSON, with the oldest desktop app its page works in.
  json: { type: "boolean", default: false },
  // What the build carries, for the `eta-host upgrade` that is about to run it. Not in the usage.
  migrations: { type: "boolean", default: false },
  help: { type: "boolean", short: "h", default: false },
} satisfies NonNullable<ParseArgsConfig["options"]>;

export const USAGE = `Usage:
  ${program} [flags]                    run the host
  ${program} install-service [flags]    run it with these flags at login, and now
  ${program} uninstall-service          remove that service; the data stays
  ${program} upgrade [version]          replace this file with a release
  ${program} backup <directory>        snapshot a stopped Host
  ${program} restore <directory>       restore Host data into an empty data directory
  ${program} restore-native <backup> <name> <directory>  restore selected native sessions
  ${program} webhook-bridge <config>   forward scoped and signed GitHub, CI and WeCom events
  ${program} --version [--json]         print the build
  ${program} --help                     print this

Flags:
  --port <n>              port, default 8787 (0 picks any free port)
  --host <addr>           interface to bind, default 127.0.0.1; tailscale is this computer's
                          tailnet address. Anything beyond loopback asks for a token
  --web-dir <dir>         built web to serve instead of the page inside this file
  --token-file <path>     turn the token gate on with this file (created if missing)
  --allow-origin <o>      another page origin that may open the socket, repeatable
  --public-url <url>      the address the browser reaches this host at
  --memory-url <url>      the memory sidecar
  --no-llm                do not load the LLM gateway
  --no-web                do not give agents web_fetch and web_search
  --searxng-url <url>     the SearXNG web_search asks

The data directory is $ETA_DATA_DIR, or ${tavren ? "$XDG_DATA_HOME/tavren (defaults to ~/.local/share/tavren)" : "$HOME/.eta"} when it is unset.
`;

/** What the parser said, without its advice about `--`; the usage is printed after it. */
export const parseFailure = (error: unknown): string =>
  error instanceof Error
    ? (error.message.split(". ")[0] ?? error.message)
    : String(error);
