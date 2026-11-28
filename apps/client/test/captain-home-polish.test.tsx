import { expect, open, test } from "nsh/test";

const fixture = "./fixtures/captain-home-polish.tsx";

test("desktop 1440px zh-CN: unready Captain guides model and project setup instead of looking ready to delegate", async () => {
  const app = await open(fixture, {
    width: 1440,
    height: 900,
    locale: "zh-CN",
  });

  // Model missing: desktop panel stays closed by default; sidebar, header, empty checklist, and quiet composer align on one primary setup CTA.
  await app.waitFor("text:先配置模型，再开始向 Captain 委派");
  expect(app.shows("label:调整面板宽度")).toBe(false);
  expect(app.shows("label:活动与待处理")).toBe(true);
  expect(app.texts()).toContain("待配置");
  expect(app.texts()).toContain("需要先配置模型");
  expect(app.texts()).toContain("请先配置模型，再向 Captain 发送指令。");
  expect(app.texts()).not.toContain("就绪，随时委派");
  // Empty Captain home keeps a single primary setup CTA (no duplicate composer button or always-open panel banner).
  expect(app.count("label:前往模型服务")).toBe(1);
  expect(app.shows("label:配置模型")).toBe(false);

  // Captain home empty view and CTA must have real non-zero viewport geometry (never 0px height).
  const homeBox = app.layout("id:captain-home-empty");
  const ctaBox = app.layout("label:前往模型服务");
  expect(homeBox).not.toBeNull();
  expect(homeBox!.height).toBeGreaterThan(120);
  expect(ctaBox).not.toBeNull();
  expect(ctaBox!.height).toBeGreaterThanOrEqual(28);

  // Primary CTA in checklist routes cleanly to Model services.
  await app.press("label:前往模型服务");
  await app.waitFor("text:model-services:1");

  // Unloaded provider target stays explicitly in checking/loading state (never premature ready).
  await app.press("label:mode-loading-unloaded");
  await app.waitFor("text:正在检查工作台状态…");
  expect(app.texts()).not.toContain("就绪，随时委派");
  expect(app.texts()).not.toContain("先配置模型，再开始向 Captain 委派");

  // Non-empty obsolete binding is authoritatively detected as stale against loaded providers.
  await app.press("label:mode-stale-model");
  await app.waitFor(
    "text:原绑定模型 removed-model 已不可用，请重新选择模型或检查模型服务。",
  );
  expect(app.texts()).not.toContain("就绪，随时委派");

  // Model ready, project missing: shows project next step and real inline projects.create.
  await app.press("label:mode-needs-project");
  await app.waitFor("text:添加项目工作区，让 Captain 落地任务交付");
  expect(app.texts()).toContain("待添加项目工作区");
  expect(app.texts()).toContain("已启用模型 claude-sonnet-4");
  expect(app.texts()).not.toContain("就绪，随时委派");

  await app.press("label:添加项目");
  await app.type("label:目录路径", "/workspace/keeltrail");
  await app.type("label:名称", "keeltrail");
  await app.press("label:添加项目");

  // After creating the project, Captain transitions cleanly to Ready; opening Activity & Pending shows quiet ready panel without empty filler.
  await app.waitFor("text:向 Captain 下达目标或拆解任务");
  expect(app.texts()).toContain("就绪，随时委派");
  await app.press("label:活动与待处理");
  await app.waitFor("text:工作台已就绪");
  expect(app.texts()).not.toContain("当前没有进行中的委派或运行任务。");
  await app.press("label:活动与待处理");

  // When earlier history exists (hasOlder=true), ConversationTimeline keeps List visible so Load earlier messages is never hidden.
  await app.press("label:mode-ready-has-older");
  await app.waitFor("text:加载更早的消息…");
});

test("desktop 1440px zh-CN: ready Captain highlights active work and pending decisions, deduplicates leaf review tasks, and retains in_review parent tasks", async () => {
  const app = await open(fixture, {
    width: 1440,
    height: 900,
    locale: "zh-CN",
  });

  await app.press("label:mode-ready-busy");
  await app.waitFor("text:当前工作与待决策");
  expect(app.shows("label:调整面板宽度")).toBe(false);
  expect(app.shows("id:panel-attention")).toBe(true);
  expect(app.texts()).toContain("2 项待你决策");
  expect(app.texts()).toContain("1 待决策");
  expect(app.texts()).toContain("1 待验收");
  expect(app.texts()).toContain("1 进行中");
  expect(app.texts()).not.toContain("还没有和 Captain 说过话");

  // Open the desktop Activity & Pending inspector on demand.
  await app.press("label:活动与待处理");
  await app.waitFor("label:调整面板宽度");

  // Leaf in_review task appears once in Needs your decision (not duplicated in Recent deliverables),
  // while the in_review parent task AND done task are both retained under Recent deliverables.
  const reviewMentions = app
    .texts()
    .filter((entry) => entry === "Verify Captain readiness banner");
  expect(reviewMentions.length).toBe(1);
  expect(app.texts()).toContain("Parent epic waiting final wrap-up");
  expect(app.texts()).toContain("Ship Runner PTY terminal");
});

test("phone 390px zh-CN: unready and ready Captain states avoid duplicate banners and show honest status", async () => {
  const app = await open(fixture, {
    width: 390,
    height: 844,
    locale: "zh-CN",
  });

  await app.waitFor("text:待配置模型");
  await app.waitFor("text:先配置模型，再开始向 Captain 委派");
  expect(app.texts()).toContain("请先配置模型，再向 Captain 发送指令。");

  await app.press("label:mode-ready-busy");
  await app.waitFor("text:2 待决策");
  await app.waitFor("text:1 待决策");
  // Redundant stacked phone proposal banner is gone; CaptainStrip routes directly to mobile Pending.
  expect(app.texts()).not.toContain("1 项提议等待你批准");
  await app.press("label:1 待决策");
  await app.waitFor("text:pending-route:1");
  await app.press("label:待你决策与验收 · 1 待决策 · 1 待验收");
  await app.waitFor("text:pending-route:2");
});

test("task execution view: compact never-run local card and localized Runner card without duplicated terminal session IDs", async () => {
  const app = await open(fixture, {
    width: 1440,
    height: 900,
    locale: "zh-CN",
  });

  await app.press("label:mode-task-exec");
  await app.waitFor("text:阶段: 已收敛");
  expect(app.texts()).toContain("还没运行过");
  expect(app.texts()).not.toContain("交付状态");
  expect(app.texts()).toContain("Core Crew (01M8G8DYSFN2…5PFJ25)");
  expect(app.texts()).not.toContain("待答问题");
  expect(app.texts()).not.toContain("running · settled");

  // Open single-member terminal: shows read-only hint without raw backticks or duplicated session/thread caption.
  await app.press("label:实时终端");
  await app.waitFor("text:KEELTRAIL_PTY_LIVE");
  expect(app.texts()).toContain(
    "当前为成员 PTY 只读视图；如需发送指令或回复，请使用下方“向 Crew 发送指令”（runner.post）。",
  );
  const sessionLines = app
    .texts()
    .filter((entry) => entry.includes("Runner 会话: 01M8G8DZHYD1…0XF3C7"));
  expect(sessionLines.length).toBe(1);
});
