import { expect, open, test } from "nsh/test";

const fixture = "./fixtures/tavren-brand.tsx";

test("Tavren rebrand at 1440px: connection pairing auth, SSH auto-confirm copy, no Eta Token Plan, and mark geometry", async () => {
  // 1. Desktop connection uses Tavren identity and explicitly shows pairing token confirmation.
  const conn = await open(fixture, {
    width: 1440,
    height: 900,
    locale: "en-US",
    urlScheme: "eta://fixture/connection",
  });
  await conn.waitFor("text:Where should Tavren run?");
  expect(conn.texts()).toContain(
    "Explicit pairing token attached. Tavren never auto-authorizes hosts on discovery.",
  );
  const connectionCopy = conn.texts().join(" ");
  expect(connectionCopy).not.toMatch(/\bEta\b/);
  expect(connectionCopy).not.toMatch(/Keeltrail/i);

  // 2. Built-in SSH machine onboarding clearly states verified daemon credential auto-confirmation.
  const ssh = await open(fixture, {
    width: 1440,
    height: 900,
    locale: "en-US",
    urlScheme: "eta://fixture/ssh",
  });
  await ssh.waitFor("label:Method");
  await ssh.press("label:Method");
  await ssh.press("label:Install over SSH");
  await ssh.waitFor(
    "text:Built-in SSH setup validates the exact public daemon enrollment proof carried over the authenticated SSH connection, so a current matching daemon connects without repeated approval. Older daemons or a manually copied command still require first-time fingerprint review.",
  );

  // 3. Model services has zero Eta Token Plan CTA or preset while keeping real providers.
  const models = await open(fixture, {
    width: 1440,
    height: 900,
    locale: "en-US",
    urlScheme: "eta://fixture/models",
  });
  await models.waitFor("label:Add a model source");
  expect(models.texts().join(" ")).not.toContain("Eta Token Plan");
  await models.press("label:Add a model source");
  await models.waitFor("label:DeepSeek");
  expect(models.texts().join(" ")).not.toContain("Eta Token Plan");
  expect(models.shows("label:OpenAI-compatible API")).toBe(true);

  // 4. Original Tavren mark and wordmark render cleanly in light and dark modes.
  const brand = await open(fixture, {
    width: 1440,
    height: 900,
    locale: "en-US",
    urlScheme: "eta://fixture/brand",
  });
  await brand.waitFor("id:tavren-wordmark-lg");
  const lightBox = brand.layout("id:tavren-wordmark-lg");
  expect(lightBox).not.toBeNull();
  expect(lightBox!.width).toBeGreaterThan(80);
  expect(lightBox!.height).toBeGreaterThanOrEqual(28);

  await brand.press("label:toggle-dark");
  await brand.waitFor("text:dark");
  const darkBox = brand.layout("id:tavren-wordmark-lg");
  expect(darkBox).not.toBeNull();
  expect(darkBox!.height).toBeGreaterThanOrEqual(28);
});

test("Tavren rebrand at 390px phone zh-CN: wordmark, explicit pairing auth, and SSH onboarding copy", async () => {
  const conn = await open(fixture, {
    width: 390,
    height: 844,
    locale: "zh-CN",
    urlScheme: "eta://fixture/connection",
  });
  await conn.waitFor("text:Tavren");
  expect(conn.texts()).toContain(
    "已附带显式配对令牌。Tavren 不会在发现主机时自动授权连接。",
  );
  expect(conn.texts().join(" ")).not.toContain("ETA");

  const ssh = await open(fixture, {
    width: 390,
    height: 844,
    locale: "zh-CN",
    urlScheme: "eta://fixture/ssh",
  });
  await ssh.waitFor("label:通过 SSH 安装");
  await ssh.press("label:通过 SSH 安装");
  await ssh.waitFor(
    "text:内置 SSH 安装会校验随已认证 SSH 连接回传的精确守护进程公钥注册证明，当前匹配版本无需重复批准；旧版守护进程或手动复制命令接入仍需首次核对指纹。",
  );
});
