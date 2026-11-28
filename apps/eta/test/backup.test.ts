import { execFileSync } from "node:child_process";
import {
  mkdir,
  readdir,
  readFile,
  readlink,
  stat,
  symlink,
  writeFile,
} from "node:fs/promises";
import { join } from "node:path";
import process from "node:process";
import { Database } from "bun:sqlite";
import { describe, expect, it } from "vitest";
import {
  acquireHostDataLock,
  backupWorkbench,
  restoreNativeSessions,
  restoreWorkbench,
} from "../src/backup";
import {
  applyMigrations,
  databasePath,
  loadMigrations,
  openDatabase,
} from "../src/db";
import { tempDir, testHost } from "./support/host";

function git(cwd: string, ...args: string[]): string {
  return execFileSync(
    "git",
    [
      "-c",
      "user.name=Backup test",
      "-c",
      "user.email=test@example.invalid",
      ...args,
    ],
    {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    },
  ).trim();
}

async function fixture() {
  const root = await tempDir("keeltrail-cold-");
  const dataDir = join(root, "host");
  const path = databasePath(dataDir);
  const db = openDatabase(path);
  applyMigrations(db, loadMigrations());
  db.exec("CREATE TABLE backup_probe (id INTEGER PRIMARY KEY, body TEXT)");
  db.query("INSERT INTO backup_probe (body) VALUES (?)").run(
    "committed-in-wal",
  );
  return { root, dataDir, path, db, destination: join(root, "backup") };
}

describe("a cold Keeltrail backup", () => {
  it("round-trips SQLite WAL, session links, native data and a usable knowledge Git repository", async () => {
    const f = await fixture();
    const kb = join(f.dataDir, "engineering-home");
    const sessionDir = join(f.dataDir, "sessions", "eta-task-saved");
    const codex = join(f.root, "codex-sessions");
    const worktree = join(f.dataDir, "worktrees", "mock-project", "task-1");
    const manifest = await (async () => {
      try {
        expect((await stat(`${f.path}-wal`)).size).toBeGreaterThan(0);
        for (const path of [
          kb,
          sessionDir,
          codex,
          worktree,
          join(f.dataDir, "run"),
        ])
          await mkdir(path, { recursive: true });
        git(kb, "init", "-q");
        await writeFile(join(kb, "decisions.md"), "# Use a stable thread\n");
        git(kb, "add", ".");
        git(kb, "commit", "-qm", "record decision");
        await writeFile(
          join(sessionDir, "meta.json"),
          '{"runtimeSession":"native-thread-1"}\n',
        );
        await writeFile(join(sessionDir, "journal.jsonl"), "{}\n");
        await writeFile(
          join(worktree, "uncommitted.txt"),
          "preserve my changes",
        );
        await writeFile(
          join(codex, "rollout.jsonl"),
          '{"id":"native-thread-1"}\n',
        );
        await writeFile(join(f.dataDir, "run", "control"), "ephemeral state");
        await writeFile(join(f.dataDir, "secret.key"), "k".repeat(32));
        if (process.platform !== "win32")
          await symlink("decisions.md", join(kb, "latest"));
        return await backupWorkbench({
          dataDir: f.dataDir,
          destination: f.destination,
          nativeSources: [{ name: "codex-sessions", path: codex }],
        });
      } finally {
        f.db.close();
      }
    })();
    expect(manifest.originalDataDir).toBe(f.dataDir);
    expect(manifest.nativeSources).toEqual(["codex-sessions"]);
    expect(manifest.entries.map((entry) => entry.path)).toContain(
      "host/engineering-home/.git/HEAD",
    );
    expect(manifest.entries.map((entry) => entry.path)).not.toContain(
      "host/eta.sqlite-wal",
    );
    expect(manifest.entries.map((entry) => entry.path)).not.toContain(
      "host/run/control",
    );
    const restored = join(f.root, "restored-host");
    await mkdir(restored);
    expect(
      await restoreWorkbench({ source: f.destination, dataDir: restored }),
    ).toEqual(manifest);
    const db = new Database(databasePath(restored), { readonly: true });
    try {
      expect(db.query("SELECT * FROM backup_probe").all()).toEqual([
        { id: 1, body: "committed-in-wal" },
      ]);
      expect(
        db.query("SELECT COUNT(*) AS count FROM eta_migrations").get(),
      ).toEqual({ count: loadMigrations().length });
    } finally {
      db.close();
    }
    expect(
      git(join(restored, "engineering-home"), "log", "-1", "--format=%s"),
    ).toBe("record decision");
    expect(
      await readFile(
        join(restored, "sessions", "eta-task-saved", "meta.json"),
        "utf8",
      ),
    ).toContain("native-thread-1");
    expect(
      await readFile(
        join(
          restored,
          "worktrees",
          "mock-project",
          "task-1",
          "uncommitted.txt",
        ),
        "utf8",
      ),
    ).toBe("preserve my changes");
    expect(await readFile(join(restored, "secret.key"), "utf8")).toBe(
      "k".repeat(32),
    );
    expect(await readdir(restored)).not.toContain("native");
    if (process.platform !== "win32") {
      expect(await readlink(join(restored, "engineering-home", "latest"))).toBe(
        "decisions.md",
      );
      expect((await stat(join(restored, "secret.key"))).mode & 0o077).toBe(0);
    }
    const native = join(f.root, "restored-native");
    await restoreNativeSessions({
      source: f.destination,
      name: "codex-sessions",
      destination: native,
    });
    expect(await readFile(join(native, "rollout.jsonl"), "utf8")).toContain(
      "native-thread-1",
    );
    const host = await testHost({ dataDir: restored, captain: false });
    expect((await fetch(`http://127.0.0.1:${host.port}/up`)).ok).toBe(true);
  });

  it("honors the Host lock and the running PID marker and releases the lock on error", async () => {
    const f = await fixture();
    f.db.close();
    const release = acquireHostDataLock(f.dataDir);
    try {
      await expect(backupWorkbench(f)).rejects.toThrow(
        /running Host or maintenance operation/,
      );
    } finally {
      release();
    }
    const marker = join(f.dataDir, "running-host.json");
    await writeFile(marker, JSON.stringify({ pid: process.pid }));
    await expect(backupWorkbench(f)).rejects.toThrow(/stop the running Host/);
    expect(() => acquireHostDataLock(f.dataDir)()).not.toThrow();
    expect(await readdir(f.root)).not.toContain("backup");
  });

  it("shares the maintenance lock with another Bun process and recovers when it exits", async () => {
    const root = await tempDir("keeltrail-maintenance-");
    const dataDir = join(root, "host");
    const lockModule = new URL("../src/backup/lock.ts", import.meta.url).href;
    const child = Bun.spawn(
      [
        process.execPath,
        "--eval",
        `
      import { acquireHostDataLock } from ${JSON.stringify(lockModule)};
      acquireHostDataLock(${JSON.stringify(dataDir)});
      console.log("held");
      setTimeout(() => {}, 10000);
    `,
      ],
      { stdout: "pipe", stderr: "pipe" },
    );
    const reader = child.stdout.getReader();
    try {
      expect(new TextDecoder().decode((await reader.read()).value)).toContain(
        "held",
      );
      expect(() => acquireHostDataLock(dataDir)).toThrow(
        /running Host or maintenance operation/,
      );
    } finally {
      reader.releaseLock();
      child.kill();
      await child.exited;
    }
    expect(() => acquireHostDataLock(dataDir)()).not.toThrow();
  });

  it("keeps existing destinations and rejects a corrupt snapshot before publishing", async () => {
    const f = await fixture();
    f.db.close();
    const destination = join(f.root, "existing");
    await mkdir(destination);
    await writeFile(join(destination, "mine"), "do not overwrite");
    await expect(backupWorkbench({ ...f, destination })).rejects.toThrow(
      /nonempty directory/,
    );
    await backupWorkbench(f);
    await expect(
      restoreWorkbench({ source: f.destination, dataDir: destination }),
    ).rejects.toThrow(/nonempty directory/);
    expect(await readFile(join(destination, "mine"), "utf8")).toBe(
      "do not overwrite",
    );
    await writeFile(join(f.destination, "host", "eta.sqlite"), "broken");
    const unused = join(f.root, "never-published");
    await expect(
      restoreWorkbench({ source: f.destination, dataDir: unused }),
    ).rejects.toThrow(/checksum verification failed/);
    const children = await readdir(f.root);
    expect(children).not.toContain("never-published");
    expect(
      children.filter((name) => /^\.keeltrail-(?:restore|backup)-/u.test(name)),
    ).toEqual([]);
  });

  it("rejects account files named as native session data", async () => {
    const f = await fixture();
    f.db.close();
    const directory = join(f.root, "native");
    await mkdir(directory);
    await writeFile(
      join(directory, "auth.json"),
      "synthetic account credentials",
    );
    await expect(
      backupWorkbench({
        ...f,
        nativeSources: [{ name: "codex", path: directory }],
      }),
    ).rejects.toThrow(/an account or secret file/);
    expect(await readdir(f.root)).not.toContain("backup");
  });

  it.skipIf(process.platform === "win32")(
    "rejects escaping links and overlapping sources",
    async () => {
      const f = await fixture();
      f.db.close();
      const privateFile = join(f.root, "private-document");
      await writeFile(privateFile, "outside the backup scope");
      await symlink("../private-document", join(f.dataDir, "external"));
      await expect(backupWorkbench(f)).rejects.toThrow(/symlink escapes/);
      await expect(
        backupWorkbench({
          ...f,
          destination: join(f.dataDir, "nested-backup"),
        }),
      ).rejects.toThrow(/separate trees/);
      expect(await readFile(privateFile, "utf8")).toBe(
        "outside the backup scope",
      );
      expect(await readdir(f.root)).not.toContain("backup");
    },
  );
});
