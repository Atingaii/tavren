import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import { until } from "./support/client";
import { fakeWeb, tempDir } from "./support/host";

it("runs and discovers a standalone Host with isolated data and bundled Web content", async () => {
  const dataDir = await tempDir("workbench-instance-");
  const webDir = await fakeWeb();
  const main = fileURLToPath(new URL("../src/main.ts", import.meta.url));
  const env = { ...process.env, ETA_DATA_DIR: dataDir };
  const child = Bun.spawn(
    [
      process.execPath,
      main,
      "--port",
      "0",
      "--web-dir",
      webDir,
      "--no-llm",
      "--no-web",
    ],
    { env, stdout: "pipe", stderr: "pipe" },
  );
  const record = join(dataDir, "running-host.json");

  try {
    await until(() => existsSync(record));
    const running = Bun.spawnSync([process.execPath, main, "running"], {
      env,
      timeout: 5_000,
    });
    expect(running.exitCode).toBe(0);
    const { address, from } = JSON.parse(running.stdout.toString()) as {
      address: string;
      from: string;
    };
    expect(from).toBe("record");
    expect(JSON.parse(readFileSync(record, "utf8")).pid).toBe(child.pid);
    expect(new URL(address).hostname).toBe("127.0.0.1");
    expect((await fetch(new URL("/up", address))).status).toBe(200);
    expect(await (await fetch(address)).text()).toContain("<title>eta</title>");
  } finally {
    child.kill("SIGTERM");
    expect(await child.exited).toBe(0);
    expect(existsSync(record)).toBe(false);
  }
}, 20_000);
