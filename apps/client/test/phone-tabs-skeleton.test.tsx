import { expect, open, test } from "nsh/test";
import { sizes } from "../src/components/tokens";
import { pluginsMessages } from "../src/i18n/messages/plugins";

const fixture = "./fixtures/phone-tabs-skeleton.tsx";

test("phone WorkspaceSkeleton keeps loading progressbar and static tab layout with zero interactive buttons", async () => {
  const app = await open(fixture, {
    width: 390,
    height: 844,
    locale: "zh-CN",
    storage: { mode: "skeleton" },
  });
  await app.waitFor("role:progressbar");

  expect(app.shows("role:progressbar")).toBe(true);
  expect(app.shows("label:正在加载 Tavren")).toBe(true);

  // Skeleton tabs must never register as interactive buttons or expose button labels.
  expect(app.count("role:button")).toBe(0);
  expect(app.count("label:Captain")).toBe(0);
  expect(app.count("label:需求")).toBe(0);
  expect(app.count("label:任务")).toBe(0);
  expect(app.count("label:聊天")).toBe(0);
  expect(app.count("label:更多")).toBe(0);

  // Visual bottom tab layout remains anchored at the bottom of the phone viewport.
  const reqText = app.layout("text:需求")!;
  expect(reqText).not.toBeNull();
  expect(reqText.y).toBeGreaterThanOrEqual(844 - sizes.phoneNav);
});

test("PhoneNavigation exposes interactive tab buttons and routes on press", async () => {
  const app = await open(fixture, {
    width: 390,
    height: 844,
    locale: "zh-CN",
    storage: { mode: "nav" },
  });
  await app.waitFor("role:button[需求]");

  expect(app.count("role:button")).toBe(5);
  expect(app.shows("text:page:captain")).toBe(true);

  await app.press("role:button[需求]");
  await app.waitFor("text:page:requirements");

  await app.press("role:button[任务]");
  await app.waitFor("text:page:tasks");

  await app.press("role:button[聊天]");
  await app.waitFor("text:page:chat");

  await app.press("role:button[更多]");
  await app.waitFor("text:page:more");

  await app.press("role:button[Captain]");
  await app.waitFor("text:page:captain");
});

test("plugin install hints refer to Host data directory plugins/<name>/ rather than hardcoded ~/.eta/plugins", () => {
  for (const key of ["noPluginsHint", "pluginsIntroShort"] as const) {
    const [en, zh] = pluginsMessages[key];
    expect(en).not.toContain("~/.eta/plugins");
    expect(zh).not.toContain("~/.eta/plugins");
    expect(en).toContain("Host data directory");
    expect(en).toContain("plugins/<name>/");
    expect(zh).toContain("主机数据目录");
    expect(zh).toContain("plugins/<name>/");
  }
});
