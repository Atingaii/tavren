import { expect, open, test } from "nsh/test";
import { border, control, icon, sizes, space } from "../src/components/tokens";

const fixture = "./fixtures/sidebar-alignment.tsx";

const rightEdge = (box: { x: number; width: number }) => box.x + box.width;

test("desktop toolbar, persistent route rail, and optional project tree align", async () => {
  const app = await open(fixture, {
    width: 1440,
    height: 900,
    locale: "en-US",
  });
  await app.waitFor("text:Tavren");
  await app.waitFor("text:Design review");

  const bar = app.layout("id:desktop-workspace-bar")!;
  expect(bar).not.toBeNull();
  expect(bar.height).toBe(control.touch);
  const rail = app.layout("id:desktop-workspace-rail")!;
  expect(rail.y).toBe(bar.y + bar.height);

  // The route rail owns primary destinations. The toolbar handles search and Settings.
  expect(app.count("id:workspace-tab-captain")).toBe(1);
  expect(app.count("id:workspace-tab-requirements")).toBe(1);
  expect(app.count("id:workspace-tab-tasks")).toBe(1);
  expect(app.count("id:workspace-tab-knowledge")).toBe(1);
  expect(app.shows("id:command-switcher-trigger")).toBe(true);
  expect(app.count("label:Captain")).toBe(1);
  expect(app.count("label:Requirements")).toBe(1);
  expect(app.count("label:Tasks")).toBe(1);
  expect(app.count("label:Knowledge")).toBe(1);
  expect(app.count("label:Settings")).toBe(1);

  const sidebar = app.layout("id:desktop-sidebar")!;
  expect(sidebar).not.toBeNull();
  expect(sidebar.width).toBe(sizes.sidebar);
  expect(sidebar.y).toBe(bar.y + bar.height);
  expect(sidebar.x).toBe(rightEdge(rail));

  const innerRight = sidebar.x + sidebar.width - border.hair;
  const rightGuide = innerRight - space[12];
  const leftGuide = sidebar.x + space[12];

  const groupsCaption = app.layout("text:Groups") ?? app.layout("text:GROUPS")!;
  const groupTimeNow = app.layout("text:now")!;
  const groupTimeMinutes = app.layout("text:29m")!;
  const newGroupButton = app.layout("label:New group")!;
  const collapseIcon = app.layout("id:sidebar-collapse-icon")!;

  expect(collapseIcon.width).toBe(icon.md);
  expect(newGroupButton.width).toBe(control.sm);
  expect(newGroupButton.height).toBe(control.sm);
  expect(Math.abs(groupsCaption.x - leftGuide)).toBeLessThanOrEqual(1);
  expect(Math.abs(rightEdge(groupTimeNow) - rightGuide)).toBeLessThanOrEqual(1);
  expect(
    Math.abs(rightEdge(groupTimeMinutes) - rightGuide),
  ).toBeLessThanOrEqual(1);

  // Projects section lists the workspace project inside the narrower navigator.
  expect(app.shows("id:sidebar-projects")).toBe(true);

  // Collapsing the tree keeps route navigation and the toolbar accessible.
  await app.press("label:Collapse sidebar");
  await app.waitFor("label:Expand sidebar");
  expect(app.shows("id:desktop-sidebar")).toBe(false);
  expect(app.shows("id:desktop-workspace-bar")).toBe(true);
  expect(app.shows("id:desktop-workspace-rail")).toBe(true);
  expect(app.shows("id:workspace-tab-captain")).toBe(true);

  await app.press("label:Expand sidebar");
  await app.waitFor("id:desktop-sidebar");
  expect(app.layout("id:desktop-sidebar")!.width).toBe(sizes.sidebar);
});

test("desktop workspace strip and navigator align cleanly in zh-CN locale", async () => {
  const app = await open(fixture, {
    width: 1440,
    height: 900,
    locale: "zh-CN",
  });
  await app.waitFor("text:Tavren");
  await app.waitFor("text:Design review");

  const sidebar = app.layout("id:desktop-sidebar")!;
  const rightGuide = sidebar.x + sidebar.width - border.hair - space[12];
  const leftGuide = sidebar.x + space[12];

  expect(app.shows("id:workspace-tab-captain")).toBe(true);
  expect(app.shows("id:workspace-tab-requirements")).toBe(true);
  expect(app.shows("id:workspace-tab-tasks")).toBe(true);
  expect(app.shows("id:workspace-tab-knowledge")).toBe(true);
  expect(app.shows("label:快速跳转")).toBe(true);

  const groupsCaption = app.layout("text:群组")!;
  const groupTimeNow = app.layout("text:刚刚")!;
  const groupTimeMinutes = app.layout("text:29 分钟")!;

  expect(Math.abs(groupsCaption.x - leftGuide)).toBeLessThanOrEqual(1);
  expect(Math.abs(rightEdge(groupTimeNow) - rightGuide)).toBeLessThanOrEqual(1);
  expect(
    Math.abs(rightEdge(groupTimeMinutes) - rightGuide),
  ).toBeLessThanOrEqual(1);
});
