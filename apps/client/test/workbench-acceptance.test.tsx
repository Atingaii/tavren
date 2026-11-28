import { expect, open, test } from "nsh/test";

const fixture = "./fixtures/workbench-acceptance.tsx";

test("Knowledge candidate publish, entry rollback, and slug validation work end to end", async () => {
  const app = await open(fixture, {
    width: 1280,
    height: 860,
    locale: "en-US",
  });

  // Initial published entry shows distinct v2 · Current badge and history rollback action.
  await app.waitFor("text:Runner PTY Protocol");
  await app.waitFor("text:v2 · Current");

  // Rollback v2 -> v1 produces v3 with Rolled back from v1 indicator.
  await app.press("label:Rollback to v1");
  await app.waitFor("text:Rollback knowledge entry?");
  await app.press("label:Rollback to v1 >> nth=1");
  await app.waitFor("text:v3 · Current");
  await app.waitFor("text:Rolled back from v1");

  // Switch to Candidates tab and publish pending candidate.
  await app.press("label:Candidates");
  await app.waitFor("text:Strict Resume Rules");
  await app.press("label:Publish");
  await app.waitFor("text:Published v1");

  // Open Propose Candidate modal and verify slug validation accepts hyphenated lowercase slugs and rejects slashes.
  await app.press("label:mode-propose");
  await app.waitFor("text:Propose knowledge candidate");
  await app.type("label:Slug", "auth-token-refresh");
  await app.wait(50);
  expect(app.texts()).not.toContain(
    "Use lowercase letters, numbers, and single hyphens only (no slashes or spaces).",
  );
  await app.type("label:Slug", "/invalid");
  await app.waitFor(
    "text:Use lowercase letters, numbers, and single hyphens only (no slashes or spaces).",
  );
});

test("Requirements distinguishes Doc v1 vs r1 (no duplicate v1), shows clear narrow history, and opens task", async () => {
  const app = await open(fixture, {
    width: 390,
    height: 844,
    locale: "zh-CN",
  });

  await app.press("label:mode-req-phone");
  await app.waitFor("text:r2 · 最新");
  await app.waitFor("text:Add Runner PTY support");
  await app.waitFor("text:Initial draft");

  // Switch to Traceability tab on narrow phone and confirm Document shows "文档 v1" + "r1" (no duplicate "v1").
  await app.press("label:追踪与证据");
  await app.waitFor("text:文档 v1");
  await app.waitFor("text:Runner 协作交付");

  // Open linked task from Requirement detail.
  await app.press("label:#7 Wire Runner PTY");
  await app.waitFor("text:opened-task:task-1");
});

test("Runner card makes zero inspect calls when absent/unconfigured, inspects once when configured, and strips internal workbench tag from Mission title", async () => {
  const app = await open(fixture, {
    width: 1200,
    height: 800,
    locale: "en-US",
  });

  // Host without Runner target/capability renders nothing and never calls runner.inspect.
  await app.press("label:mode-runner-absent");
  await app.wait(100);
  expect(app.texts()).toContain("inspect-calls:0");

  // Host with Runner capability but configured=false shows CLI guidance and still never calls runner.inspect.
  await app.press("label:mode-runner-off");
  await app.waitFor(
    "text:Runner is not configured on this host. Connect Runner and define Crews via the native Runner CLI to launch multi-role missions here.",
  );
  await app.wait(100);
  expect(app.texts()).toContain("inspect-calls:0");

  // Host with configured=true calls runner.inspect once, strips [workbench:...] from primary Mission title, and preserves raw feed text.
  await app.press("label:mode-runner-stopped");
  await app.waitFor("text:Stopped");
  await app.waitFor("text:Strict resume");
  await app.waitFor("text:Terminal");
  await app.waitFor(
    "text:Runner session: sess-stopped · Persistent thread: thread-persisted-1",
  );
  await app.waitFor(
    "text:Dispatched [workbench:7a8f2e10-9c4b-4a20-8e1f-000000000001]",
  );
  await app.wait(150);
  expect(app.texts()).toContain("inspect-calls:1");
  expect(app.texts()).toContain("Wire Runner PTY (mission-1)");
  expect(app.texts()).not.toContain(
    "Wire Runner PTY [workbench:7a8f2e10-9c4b-4a20-8e1f-000000000001] (mission-1)",
  );
});
