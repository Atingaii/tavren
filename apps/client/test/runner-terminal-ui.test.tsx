import { expect, open, test } from "nsh/test";

const fixture = "./fixtures/runner-terminal-ui.tsx";

test("RunnerTerminalPanel renders PTY snapshot, streams chunks, resyncs on reset, and closes on switch/close", async () => {
  const app = await open(fixture, {
    width: 1200,
    height: 800,
    locale: "en-US",
  });

  // Initial snapshot and read-only metadata render immediately.
  await app.waitFor("text:Read-only PTY");
  await app.waitFor("text:96×28");
  await app.waitFor("text:lead-initial-snap");

  // Incremental chunk streams in, then server `reset: true` triggers automatic fresh openTerminal.
  await app.waitFor("text:lead-resynced-snap");

  // Switching member tab closes previous terminalId (term-2) and opens reviewer session.
  await app.press("label:@reviewer");
  await app.waitFor("text:reviewer-pty-ready");
  await app.waitFor("text:closed:term-2");

  // Closing terminal cleans up active terminalId (term-3).
  await app.press("label:Close terminal");
  await app.waitFor("text:closed:term-2,term-3");
});

test("DelegationSettings handles concurrent version conflict and reloads latest policy", async () => {
  const app = await open(fixture, {
    width: 1200,
    height: 800,
    locale: "en-US",
  });

  await app.press("label:switch-to-policy");
  await app.waitFor("text:Version v2");

  // Toggle Runner delegation and attempt save -> triggers server conflict.
  await app.press("label:Runner Crew delegation");
  await app.press("label:Save policy");
  await app.waitFor("text:Policy changed in another session");

  // Reloading latest policy fetches v3 cleanly.
  await app.press("label:Reload latest policy");
  await app.waitFor("text:Version v3");
  expect(app.layout("text:Version v3")).not.toBeNull();
});
