import { expect, test } from "nsh/test";
import {
  ansi256Color,
  decodeBase64Bytes,
  TerminalEmulator,
} from "../src/pages/tasks/runner-terminal-emulator";

function toBase64(text: string): string {
  return Buffer.from(text, "utf8").toString("base64");
}

test("decodes base64 PTY chunks including split multi-byte UTF-8 sequences", () => {
  const emu = new TerminalEmulator(40, 10);
  const utf8 = Buffer.from("进度: 完成 ✓\r\n", "utf8");
  const firstHalf = utf8.subarray(0, 4).toString("base64");
  const secondHalf = utf8.subarray(4).toString("base64");

  emu.writeBase64(firstHalf);
  emu.writeBase64(secondHalf);

  expect(emu.getPlainText()).toBe("进度: 完成 ✓");
});

test("handles carriage return overwrites, erase-line, and SGR colors safely", () => {
  const emu = new TerminalEmulator(40, 10);
  emu.writeBase64(
    toBase64(
      "loading...\r\x1B[2K\x1B[1;32mPASS\x1B[0m \x1B[38;2;12;34;56mrgb\x1B[0m",
    ),
  );

  expect(emu.getPlainText()).toBe("PASS rgb");
  const lines = emu.getLines();
  expect(lines.length).toBe(1);
  expect(lines[0]!.spans[0]).toEqual({
    text: "PASS",
    fg: { kind: "ansi", index: 2 },
    bold: true,
  });
  expect(lines[0]!.spans[2]).toEqual({
    text: "rgb",
    fg: { kind: "rgb", r: 12, g: 34, b: 56 },
  });
});

test("switches cleanly between primary and alternate screen buffers (?1049h / ?1049l)", () => {
  const emu = new TerminalEmulator(30, 5);
  emu.writeText("primary line 1\r\nprimary line 2");
  expect(emu.isAlternateScreen()).toBe(false);

  emu.writeText("\x1B[?1049h\x1B[1;1HTUI screen");
  expect(emu.isAlternateScreen()).toBe(true);
  expect(emu.getPlainText()).toBe("TUI screen");

  emu.writeText("\x1B[?1049l");
  expect(emu.isAlternateScreen()).toBe(false);
  expect(emu.getPlainText()).toBe("primary line 1\nprimary line 2");
});

test("discards OSC and DCS sequences without executing or leaking escape payloads", () => {
  const emu = new TerminalEmulator(80, 5);
  emu.writeText(
    "\x1B]0;malicious <script>alert(1)</script>\x07\x1B]8;;javascript:alert(1)\x1B\\safe-link\x1B]8;;\x1B\\\x1BPignored-dcs\x1B\\",
  );

  expect(emu.getPlainText()).toBe("safe-link");
});

test("maps xterm 256-color indices accurately", () => {
  expect(ansi256Color(9)).toEqual({ kind: "ansi", index: 9 });
  expect(ansi256Color(196)).toEqual({ kind: "rgb", r: 255, g: 0, b: 0 });
  expect(ansi256Color(232)).toEqual({ kind: "rgb", r: 8, g: 8, b: 8 });
  expect(decodeBase64Bytes("")).toEqual(new Uint8Array(0));
});
