import { expect, open, test } from "nsh/test";
import { palette } from "../src/components/theme";
import { control, sizes } from "../src/components/tokens";

const fixture = "./fixtures/obsidian-workbench.tsx";

for (const scheme of ["dark", "light"] as const) {
  test(`desktop 1440px (${scheme}): workspace rail, centered Captain canvas, native Codex notice, and ⌘K switcher`, async () => {
    const app = await open(fixture, {
      width: 1440,
      height: 900,
      locale: "en-US",
      platform: "macos",
      colorScheme: scheme,
      urlScheme: `eta://fixture/${scheme}`,
    });

    await app.waitFor("id:desktop-workspace-bar");
    await app.waitFor("id:captain-home-empty");

    // 1. Smoked-obsidian / cool-slate chrome and distinct Cobalt focus token exist cleanly in both themes.
    const c = palette(scheme);
    expect(c.canvas).toBe(scheme === "dark" ? "#0e0e10" : "#faf9f7");
    expect(c.blue).toBe(scheme === "dark" ? "#5c9aff" : "#2358d9");

    // 2. The workspace rail keeps destinations independent of the project and session tree.
    const bar = app.layout("id:desktop-workspace-bar")!;
    const rail = app.layout("id:desktop-workspace-rail")!;
    const sidebar = app.layout("id:desktop-sidebar")!;
    expect(bar.height).toBe(control.touch);
    expect(sidebar.x).toBe(rail.x + rail.width);
    expect(sidebar.width).toBe(sizes.sidebar);
    expect(app.count("id:workspace-tab-captain")).toBe(1);
    expect(app.count("id:workspace-tab-requirements")).toBe(1);
    expect(app.count("id:workspace-tab-tasks")).toBe(1);
    expect(app.count("id:workspace-tab-knowledge")).toBe(1);
    expect(app.shows("id:sidebar-projects")).toBe(true);

    // 3. The centered canvas shows native Codex detection with the Activity panel closed.
    const home = app.layout("id:captain-home-empty")!;
    const paneMidpoint = (sidebar.x + sidebar.width + 1440) / 2;
    expect(Math.abs(home.x + home.width / 2 - paneMidpoint)).toBeLessThan(16);
    expect(app.shows("label:Resize panel")).toBe(false);
    await app.waitFor(
      "text:/Native runtimes ready on connected machines: Codex/",
    );

    // 4. Real ⌘K switcher searches ALL loaded requirements & tasks (even beyond the newest 12),
    // caps only displayed results, prints no stale Cmd+1 hints, opens via Enter, and closes via Escape.
    await app.keyboard.press("mod+k");
    await app.waitFor("id:command-switcher");
    // No stale Cmd+1 / ⌘1 shortcut hint printed when it won't fire inside editors.
    expect(app.shows("text:⌘1")).toBe(false);
    expect(app.shows("text:Cmd+1")).toBe(false);
    // Unfiltered no-query list caps dynamic items (oldest REQ-1 is hidden until searched).
    expect(app.shows("id:command-item-req:req-1")).toBe(false);
    // Searching finds the oldest requirement (index > 12) and navigates on Enter.
    await app.type("label:Command switcher", "REQ-1");
    await app.waitFor("id:command-item-req:req-1");
    await app.keyboard.press("enter");
    await app.waitUntil(() => !app.shows("id:command-switcher"));
    await app.waitFor("text:Details for Legacy audit retention specification.");

    // Searching also finds older tasks past the newest 12.
    await app.keyboard.press("mod+k");
    await app.waitFor("id:command-switcher");
    await app.type("label:Command switcher", "webhook replay");
    await app.waitFor("id:command-item-task:task-1");
    await app.keyboard.press("enter");
    await app.waitUntil(() => !app.shows("id:command-switcher"));
    await app.waitFor("text:Archive legacy webhook replay queue");

    // Re-open switcher via trigger button, press Escape to dismiss without changing page.
    await app.press("id:command-switcher-trigger");
    await app.waitFor("id:command-switcher");
    await app.keyboard.press("escape");
    await app.waitUntil(() => !app.shows("id:command-switcher"));
    expect(app.shows("text:Archive legacy webhook replay queue")).toBe(true);

    // 5. Switch to Tasks via top workspace tab and back to Captain via workspace tab.
    await app.press("id:workspace-tab-tasks");
    await app.waitFor("text:Verify Codex CLI native dispatch");
    await app.press("id:workspace-tab-captain");
    await app.waitFor("id:captain-home-empty");

    // 6. Nested modal guard: when Settings is open, ⌘K must NOT steal focus or open over Settings.
    await app.press("label:Settings");
    await app.waitFor("label:Model services");
    await app.keyboard.press("mod+k");
    await app.wait(100);
    expect(app.shows("id:command-switcher")).toBe(false);
  });
}

test("desktop project navigator shows full title above path, discloses all projects (>5), and routes to clicked project scope", async () => {
  const app = await open(fixture, {
    width: 1440,
    height: 900,
    locale: "en-US",
    platform: "macos",
    colorScheme: "dark",
    urlScheme: "eta://fixture/dark",
  });

  await app.waitFor("id:sidebar-projects");

  // 1. Project name spans full inner sidebar width and long path sits cleanly on a second line below it.
  const sidebar = app.layout("id:desktop-sidebar")!;
  const nameBox = app.layout("id:sidebar-project-name-p1")!;
  const pathBox = app.layout("id:sidebar-project-path-p1")!;
  expect(nameBox.width).toBeGreaterThanOrEqual(sidebar.width - 48);
  expect(pathBox.y).toBeGreaterThan(nameBox.y);

  // 2. No silent 5-project cap: 6th project is reachable via the functional Show all disclosure button.
  expect(app.shows("id:sidebar-project-p6")).toBe(false);
  await app.press("id:sidebar-projects-toggle");
  await app.waitFor("id:sidebar-project-p6");
  await app.press("id:sidebar-projects-toggle");
  await app.waitUntil(() => !app.shows("id:sidebar-project-p6"));

  // A project branch reveals its real sessions without navigating off the page.
  expect(app.shows("id:sidebar-project-session-grp-1")).toBe(false);
  await app.press("id:sidebar-project-expand-p1");
  await app.waitFor("id:sidebar-project-session-grp-1");
  await app.press("id:sidebar-project-expand-p1");
  await app.waitUntil(() => !app.shows("id:sidebar-project-session-grp-1"));

  // 3. Clicking project 1 scopes Requirements to project 1 (not project 2's requirements).
  await app.press("id:sidebar-project-p1");
  await app.waitFor("text:Wire dual-agent Codex and Agy workbench flow");
  expect(app.shows("text:Multi-currency invoice reconciliation")).toBe(false);

  // 4. Clicking project 2 switches Requirements scope to project 2 and clears project 1's selection.
  await app.press("id:sidebar-project-p2");
  await app.waitFor("text:Multi-currency invoice reconciliation");
  await app.waitFor("text:Details for Multi-currency invoice reconciliation.");
  expect(app.shows("text:Wire dual-agent Codex and Agy workbench flow")).toBe(
    false,
  );

  // 5. On Knowledge, clicking a project switches Knowledge to that project with cleared old slug.
  await app.press("id:workspace-tab-knowledge");
  await app.waitFor("text:Core platform runbook");
  await app.press("id:sidebar-project-p2");
  await app.waitFor("text:Billing ledger runbook");
});

test("phone 390px and tablet 834px keep responsive one-pane-first and rail navigation without horizontal overflow", async () => {
  const phone = await open(fixture, {
    width: 390,
    height: 844,
    locale: "zh-CN",
    urlScheme: "eta://fixture/dark",
  });
  await phone.waitFor("id:captain-home-empty");
  expect(phone.shows("id:desktop-workspace-bar")).toBe(false);
  expect(phone.shows("label:Captain")).toBe(true);
  expect(phone.shows("label:需求")).toBe(true);
  expect(phone.shows("label:任务")).toBe(true);
  const homeBox = phone.layout("id:captain-home-empty")!;
  expect(homeBox.x + homeBox.width).toBeLessThanOrEqual(390);

  await phone.press("label:需求");
  await phone.waitFor("label:REQ-1 Legacy audit retention specification");
  await phone.type("label:搜索需求", "Legacy audit retention");
  const requirement = "label:REQ-1 Legacy audit retention specification";
  await phone.waitFor(requirement);
  const requirementBox = phone.layout(requirement)!;
  expect(requirementBox.width).toBeGreaterThanOrEqual(360);
  expect(requirementBox.x + requirementBox.width).toBeLessThanOrEqual(390);
  await phone.press(requirement);
  await phone.waitFor("text:Details for Legacy audit retention specification.");
  phone.dispose();

  const tablet = await open(fixture, {
    width: 834,
    height: 1112,
    locale: "en-US",
    urlScheme: "eta://fixture/light",
  });
  await tablet.waitFor("id:captain-home-empty");
  expect(tablet.shows("id:desktop-workspace-bar")).toBe(false);
  expect(tablet.shows("label:Collapse sidebar")).toBe(true);
  const tabletHome = tablet.layout("id:captain-home-empty")!;
  expect(tabletHome.x + tabletHome.width).toBeLessThanOrEqual(834);
  tablet.dispose();
});
