import process from "node:process";
import { createWebhookBridge, MAX_BRIDGE_BODY } from "./bridge";
import { parseBridgeConfig } from "./bridge-config";

export async function runWebhookBridge(configPath: string): Promise<void> {
  let rawConfig: unknown;
  try {
    rawConfig = await Bun.file(configPath).json();
  } catch {
    throw new Error("Could not read webhook bridge configuration as JSON.");
  }
  const config = parseBridgeConfig(rawConfig, process.env);
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: config.port,
    maxRequestBodySize: MAX_BRIDGE_BODY,
    fetch: createWebhookBridge(config),
  });
  process.stdout.write(
    `Tavren webhook bridge listening on ${server.url.origin}\n`,
  );
  await new Promise<void>((resolve, reject) => {
    const stop = () => {
      process.off("SIGINT", stop);
      process.off("SIGTERM", stop);
      void server.stop(true).then(resolve, reject);
    };
    process.once("SIGINT", stop);
    process.once("SIGTERM", stop);
  });
}

if (import.meta.main) {
  const path = process.argv[2];
  if (path === undefined || process.argv.length !== 3) {
    console.error("Usage: tavren webhook-bridge <bridge.json>");
    process.exit(2);
  }
  void runWebhookBridge(path).catch((error: unknown) => {
    console.error(
      error instanceof Error ? error.message : "Webhooks could not start.",
    );
    process.exit(2);
  });
}
