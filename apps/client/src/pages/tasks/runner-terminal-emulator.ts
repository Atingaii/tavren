/**
 * Safe, zero-dependency VT100/ANSI read-only terminal screen emulator.
 *
 * Security model:
 * - Decodes raw base64 PTY bytes via streaming UTF-8 `TextDecoder`.
 * - Strictly interprets display control sequences (CSI cursor/erase/scroll/SGR,
 *   alternate screen buffer) into a bounded `cols x rows` character cell grid.
 * - Consumes and discards OSC/DCS/APC/PM/SOS sequences without ever executing
 *   commands, scripts, HTML, or opening links.
 */

export type TerminalColor =
  | { kind: "ansi"; index: number }
  | { kind: "rgb"; r: number; g: number; b: number };

interface TerminalStyle {
  fg?: TerminalColor;
  bg?: TerminalColor;
  bold?: boolean;
  dim?: boolean;
  italic?: boolean;
  underline?: boolean;
  inverse?: boolean;
}

export interface TerminalSpan extends TerminalStyle {
  text: string;
}

export interface TerminalRenderLine {
  index: number;
  spans: TerminalSpan[];
}

interface Cell {
  ch: string;
  fg?: TerminalColor;
  bg?: TerminalColor;
  bold: boolean;
  dim: boolean;
  italic: boolean;
  underline: boolean;
  inverse: boolean;
}

interface SavedCursor {
  row: number;
  col: number;
  pendingWrap: boolean;
  style: Required<
    Pick<Cell, "bold" | "dim" | "italic" | "underline" | "inverse">
  > & {
    fg?: TerminalColor;
    bg?: TerminalColor;
  };
}

interface ScreenBuffer {
  cols: number;
  rows: number;
  grid: Cell[][];
  row: number;
  col: number;
  pendingWrap: boolean;
  scrollTop: number;
  scrollBottom: number;
  saved: SavedCursor | null;
}

const MIN_COLS = 1;
const MAX_COLS = 400;
const MIN_ROWS = 1;
const MAX_ROWS = 200;
const DEFAULT_SCROLLBACK = 400;
const MAX_ESC_PARAM_LEN = 128;

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.max(min, Math.min(max, Math.trunc(value)));
}

function emptyCell(bg?: TerminalColor): Cell {
  return {
    ch: " ",
    bg,
    bold: false,
    dim: false,
    italic: false,
    underline: false,
    inverse: false,
  };
}

function makeRow(cols: number, bg?: TerminalColor): Cell[] {
  return Array.from({ length: cols }, () => emptyCell(bg));
}

function makeScreen(cols: number, rows: number): ScreenBuffer {
  return {
    cols,
    rows,
    grid: Array.from({ length: rows }, () => makeRow(cols)),
    row: 0,
    col: 0,
    pendingWrap: false,
    scrollTop: 0,
    scrollBottom: rows - 1,
    saved: null,
  };
}

function colorEqual(
  a: TerminalColor | undefined,
  b: TerminalColor | undefined,
): boolean {
  if (a === b) return true;
  if (!a || !b || a.kind !== b.kind) return false;
  if (a.kind === "ansi" && b.kind === "ansi") return a.index === b.index;
  if (a.kind === "rgb" && b.kind === "rgb") {
    return a.r === b.r && a.g === b.g && a.b === b.b;
  }
  return false;
}

function sameStyle(a: Cell, b: Cell): boolean {
  return (
    a.bold === b.bold &&
    a.dim === b.dim &&
    a.italic === b.italic &&
    a.underline === b.underline &&
    a.inverse === b.inverse &&
    colorEqual(a.fg, b.fg) &&
    colorEqual(a.bg, b.bg)
  );
}

/** Converts an xterm 256-color palette index (0..255) into a `TerminalColor`. */
export function ansi256Color(index: number): TerminalColor {
  const n = clamp(index, 0, 255);
  if (n < 16) return { kind: "ansi", index: n };
  if (n < 232) {
    const cube = n - 16;
    const levels = [0, 95, 135, 175, 215, 255] as const;
    const r = levels[Math.floor(cube / 36) % 6]!;
    const g = levels[Math.floor(cube / 6) % 6]!;
    const b = levels[cube % 6]!;
    return { kind: "rgb", r, g, b };
  }
  const gray = 8 + (n - 232) * 10;
  return { kind: "rgb", r: gray, g: gray, b: gray };
}

/** Safe base64 decoder working in Web, NSH native JS runtime, and Bun/Node. */
export function decodeBase64Bytes(base64: string): Uint8Array {
  if (!base64) return new Uint8Array(0);
  if (typeof globalThis.atob === "function") {
    const binary = globalThis.atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  }
  // Fallback when running under Node/Bun without `atob`.
  return new Uint8Array(Buffer.from(base64, "base64"));
}

function rowTrimmedLength(cells: readonly Cell[]): number {
  let end = cells.length;
  while (end > 0) {
    const cell = cells[end - 1]!;
    if (
      cell.ch !== " " ||
      cell.bg !== undefined ||
      cell.inverse ||
      cell.underline
    ) {
      break;
    }
    end -= 1;
  }
  return end;
}

function rowToSpans(cells: readonly Cell[]): TerminalSpan[] {
  const length = rowTrimmedLength(cells);
  if (length === 0) return [{ text: "\u00A0" }];
  const spans: TerminalSpan[] = [];
  let start = 0;
  while (start < length) {
    const head = cells[start]!;
    let end = start + 1;
    while (end < length && sameStyle(head, cells[end]!)) {
      end += 1;
    }
    let text = "";
    for (let i = start; i < end; i += 1) {
      const ch = cells[i]!.ch;
      // Preserve exact column spacing in non-pre text layouts.
      text += ch === " " ? "\u00A0" : ch;
    }
    spans.push({
      text,
      ...(head.fg ? { fg: head.fg } : {}),
      ...(head.bg ? { bg: head.bg } : {}),
      ...(head.bold ? { bold: true } : {}),
      ...(head.dim ? { dim: true } : {}),
      ...(head.italic ? { italic: true } : {}),
      ...(head.underline ? { underline: true } : {}),
      ...(head.inverse ? { inverse: true } : {}),
    });
    start = end;
  }
  return spans;
}

function rowToPlainText(cells: readonly Cell[]): string {
  let end = cells.length;
  while (end > 0 && cells[end - 1]!.ch === " ") end -= 1;
  let out = "";
  for (let i = 0; i < end; i += 1) out += cells[i]!.ch;
  return out;
}

type ParserState =
  | "normal"
  | "esc"
  | "csi"
  | "osc"
  | "osc_esc"
  | "dcs"
  | "dcs_esc"
  | "charset";

export class TerminalEmulator {
  private primary: ScreenBuffer;
  private alternate: ScreenBuffer;
  private active: ScreenBuffer;
  private usingAlternate = false;
  private scrollback: Cell[][] = [];
  private readonly maxScrollback: number;
  private decoder: TextDecoder;
  private state: ParserState = "normal";
  private csiBuf = "";
  private fg: TerminalColor | undefined;
  private bg: TerminalColor | undefined;
  private bold = false;
  private dim = false;
  private italic = false;
  private underline = false;
  private inverse = false;
  private cursorVisible = true;

  constructor(cols = 80, rows = 24, maxScrollback = DEFAULT_SCROLLBACK) {
    const safeCols = clamp(cols, MIN_COLS, MAX_COLS);
    const safeRows = clamp(rows, MIN_ROWS, MAX_ROWS);
    this.maxScrollback = Math.max(0, maxScrollback);
    this.primary = makeScreen(safeCols, safeRows);
    this.alternate = makeScreen(safeCols, safeRows);
    this.active = this.primary;
    this.decoder = new TextDecoder("utf-8", { fatal: false });
  }

  reset(cols?: number, rows?: number): void {
    const safeCols = clamp(cols ?? this.primary.cols, MIN_COLS, MAX_COLS);
    const safeRows = clamp(rows ?? this.primary.rows, MIN_ROWS, MAX_ROWS);
    this.primary = makeScreen(safeCols, safeRows);
    this.alternate = makeScreen(safeCols, safeRows);
    this.active = this.primary;
    this.usingAlternate = false;
    this.scrollback = [];
    this.decoder = new TextDecoder("utf-8", { fatal: false });
    this.state = "normal";
    this.csiBuf = "";
    this.resetStyle();
    this.cursorVisible = true;
  }

  getSize(): { cols: number; rows: number } {
    return { cols: this.active.cols, rows: this.active.rows };
  }

  getCursor(): { row: number; col: number; visible: boolean } {
    return {
      row: this.active.row,
      col: this.active.col,
      visible: this.cursorVisible,
    };
  }

  isAlternateScreen(): boolean {
    return this.usingAlternate;
  }

  writeBase64(base64: string): void {
    if (!base64) return;
    this.writeBytes(decodeBase64Bytes(base64));
  }

  writeBytes(bytes: Uint8Array): void {
    if (!bytes.length) return;
    const text = this.decoder.decode(bytes, { stream: true });
    if (text) this.writeText(text);
  }

  writeText(text: string): void {
    for (const ch of text) {
      this.consumeChar(ch);
    }
  }

  getLines(): TerminalRenderLine[] {
    const allRows = this.usingAlternate
      ? this.active.grid
      : [...this.scrollback, ...this.active.grid];

    // Trim trailing completely blank lines below the cursor on the primary screen.
    let end = allRows.length;
    const minEnd = this.usingAlternate
      ? this.active.rows
      : this.scrollback.length + this.active.row + 1;
    while (end > minEnd && rowTrimmedLength(allRows[end - 1]!) === 0) {
      end -= 1;
    }
    if (end === 0) return [];
    const lines: TerminalRenderLine[] = [];
    for (let i = 0; i < end; i += 1) {
      lines.push({ index: i, spans: rowToSpans(allRows[i]!) });
    }
    return lines;
  }

  getPlainText(): string {
    const allRows = this.usingAlternate
      ? this.active.grid
      : [...this.scrollback, ...this.active.grid];
    let end = allRows.length;
    while (end > 0 && rowToPlainText(allRows[end - 1]!).length === 0) {
      end -= 1;
    }
    const out: string[] = [];
    for (let i = 0; i < end; i += 1) {
      out.push(rowToPlainText(allRows[i]!));
    }
    return out.join("\n");
  }

  private resetStyle(): void {
    this.fg = undefined;
    this.bg = undefined;
    this.bold = false;
    this.dim = false;
    this.italic = false;
    this.underline = false;
    this.inverse = false;
  }

  private consumeChar(ch: string): void {
    const code = ch.charCodeAt(0);
    switch (this.state) {
      case "normal":
        this.consumeNormal(ch, code);
        return;
      case "esc":
        this.consumeEsc(ch);
        return;
      case "charset":
        this.state = "normal";
        return;
      case "csi":
        this.consumeCsi(ch, code);
        return;
      case "osc":
        if (code === 0x07) {
          this.state = "normal";
        } else if (code === 0x1b) {
          this.state = "osc_esc";
        }
        return;
      case "osc_esc":
        this.state = ch === "\\" ? "normal" : "osc";
        return;
      case "dcs":
        if (code === 0x1b) this.state = "dcs_esc";
        return;
      case "dcs_esc":
        this.state = ch === "\\" ? "normal" : "dcs";
        break;
    }
  }

  private consumeNormal(ch: string, code: number): void {
    if (code === 0x1b) {
      this.state = "esc";
      return;
    }
    if (code === 0x0d) {
      this.active.col = 0;
      this.active.pendingWrap = false;
      return;
    }
    if (code === 0x0a || code === 0x0b || code === 0x0c) {
      this.lineFeed();
      return;
    }
    if (code === 0x08) {
      this.active.pendingWrap = false;
      if (this.active.col > 0) this.active.col -= 1;
      return;
    }
    if (code === 0x09) {
      this.active.pendingWrap = false;
      const nextTab = (Math.floor(this.active.col / 8) + 1) * 8;
      this.active.col = Math.min(this.active.cols - 1, nextTab);
      return;
    }
    // Ignore other C0/C1 control characters (BEL, NUL, SI, SO, etc.).
    if (code < 0x20 || code === 0x7f) return;

    this.putPrintable(ch);
  }

  private consumeEsc(ch: string): void {
    this.state = "normal";
    switch (ch) {
      case "[":
        this.csiBuf = "";
        this.state = "csi";
        return;
      case "]":
        this.state = "osc";
        return;
      case "P":
      case "^":
      case "_":
      case "X":
        this.state = "dcs";
        return;
      case "(":
      case ")":
      case "*":
      case "+":
        this.state = "charset";
        return;
      case "7":
        this.saveCursor();
        return;
      case "8":
        this.restoreCursor();
        return;
      case "D":
        this.lineFeed();
        return;
      case "E":
        this.active.col = 0;
        this.lineFeed();
        return;
      case "M":
        this.reverseIndex();
        return;
      case "c":
        this.reset(this.primary.cols, this.primary.rows);
        break;
      default:
        break;
    }
  }

  private consumeCsi(ch: string, code: number): void {
    // Final byte of a CSI sequence is in 0x40..0x7E (`@`..`~`).
    if (code >= 0x40 && code <= 0x7e) {
      const raw = this.csiBuf;
      this.csiBuf = "";
      this.state = "normal";
      this.executeCsi(raw, ch);
      return;
    }
    // Control bytes inside CSI abort cleanly to avoid desync.
    if (code < 0x20) {
      this.csiBuf = "";
      this.state = "normal";
      this.consumeNormal(ch, code);
      return;
    }
    if (this.csiBuf.length < MAX_ESC_PARAM_LEN) {
      this.csiBuf += ch;
    }
  }

  private executeCsi(raw: string, cmd: string): void {
    const isPrivate = raw.startsWith("?");
    const body = isPrivate ? raw.slice(1) : raw;
    // Strip trailing intermediate chars (e.g. ` ` in `CSI 2 q`) safely.
    const paramStr = body.replace(/[^0-9;:].*$/, "");
    const params =
      paramStr.length === 0
        ? []
        : paramStr.split(/[;:]/).map((part) => (part ? Number(part) : 0));
    const p1 = (fallback: number) =>
      params[0] && params[0] > 0 ? params[0] : fallback;
    const p2 = (fallback: number) =>
      params[1] && params[1] > 0 ? params[1] : fallback;

    if (isPrivate) {
      this.executePrivateMode(params, cmd);
      return;
    }

    switch (cmd) {
      case "A":
        this.active.row = Math.max(
          this.active.scrollTop,
          this.active.row - p1(1),
        );
        this.active.pendingWrap = false;
        return;
      case "B":
        this.active.row = Math.min(
          this.active.scrollBottom,
          this.active.row + p1(1),
        );
        this.active.pendingWrap = false;
        return;
      case "C":
        this.active.col = Math.min(
          this.active.cols - 1,
          this.active.col + p1(1),
        );
        this.active.pendingWrap = false;
        return;
      case "D":
        this.active.col = Math.max(0, this.active.col - p1(1));
        this.active.pendingWrap = false;
        return;
      case "E":
        this.active.row = Math.min(
          this.active.scrollBottom,
          this.active.row + p1(1),
        );
        this.active.col = 0;
        this.active.pendingWrap = false;
        return;
      case "F":
        this.active.row = Math.max(
          this.active.scrollTop,
          this.active.row - p1(1),
        );
        this.active.col = 0;
        this.active.pendingWrap = false;
        return;
      case "G":
      case "`":
        this.active.col = clamp(p1(1) - 1, 0, this.active.cols - 1);
        this.active.pendingWrap = false;
        return;
      case "d":
        this.active.row = clamp(p1(1) - 1, 0, this.active.rows - 1);
        this.active.pendingWrap = false;
        return;
      case "H":
      case "f":
        this.active.row = clamp(p1(1) - 1, 0, this.active.rows - 1);
        this.active.col = clamp(p2(1) - 1, 0, this.active.cols - 1);
        this.active.pendingWrap = false;
        return;
      case "J":
        this.eraseDisplay(params[0] ?? 0);
        return;
      case "K":
        this.eraseLine(params[0] ?? 0);
        return;
      case "X": {
        const count = p1(1);
        const line = this.active.grid[this.active.row]!;
        for (
          let c = this.active.col;
          c < Math.min(this.active.cols, this.active.col + count);
          c += 1
        ) {
          line[c] = emptyCell(this.bg);
        }
        return;
      }
      case "P": {
        const count = Math.min(p1(1), this.active.cols - this.active.col);
        const line = this.active.grid[this.active.row]!;
        line.splice(this.active.col, count);
        while (line.length < this.active.cols) line.push(emptyCell(this.bg));
        return;
      }
      case "@": {
        const count = Math.min(p1(1), this.active.cols - this.active.col);
        const line = this.active.grid[this.active.row]!;
        const blanks = Array.from({ length: count }, () => emptyCell(this.bg));
        line.splice(this.active.col, 0, ...blanks);
        line.length = this.active.cols;
        return;
      }
      case "L":
        this.scrollRegionDown(this.active.row, this.active.scrollBottom, p1(1));
        return;
      case "M":
        this.scrollRegionUp(
          this.active.row,
          this.active.scrollBottom,
          p1(1),
          false,
        );
        return;
      case "S":
        this.scrollRegionUp(
          this.active.scrollTop,
          this.active.scrollBottom,
          p1(1),
          !this.usingAlternate && this.active.scrollTop === 0,
        );
        return;
      case "T":
        this.scrollRegionDown(
          this.active.scrollTop,
          this.active.scrollBottom,
          p1(1),
        );
        return;
      case "r": {
        const top = clamp((params[0] || 1) - 1, 0, this.active.rows - 1);
        const bottom = clamp(
          (params[1] || this.active.rows) - 1,
          top,
          this.active.rows - 1,
        );
        this.active.scrollTop = top;
        this.active.scrollBottom = bottom;
        this.active.row = 0;
        this.active.col = 0;
        this.active.pendingWrap = false;
        return;
      }
      case "s":
        this.saveCursor();
        return;
      case "u":
        this.restoreCursor();
        return;
      case "m":
        this.applySgr(params.length ? params : [0]);
        break;
      default:
        break;
    }
  }

  private executePrivateMode(params: number[], cmd: string): void {
    const enable = cmd === "h";
    if (cmd !== "h" && cmd !== "l") return;
    for (const mode of params) {
      if (mode === 25) {
        this.cursorVisible = enable;
      } else if (mode === 1049 || mode === 1047 || mode === 47) {
        if (enable && !this.usingAlternate) {
          if (mode === 1049) this.saveCursor();
          this.alternate = makeScreen(this.primary.cols, this.primary.rows);
          this.active = this.alternate;
          this.usingAlternate = true;
        } else if (!enable && this.usingAlternate) {
          this.active = this.primary;
          this.usingAlternate = false;
          if (mode === 1049) this.restoreCursor();
        }
      }
    }
  }

  private applySgr(params: number[]): void {
    for (let i = 0; i < params.length; i += 1) {
      const code = params[i] ?? 0;
      if (code === 0) {
        this.resetStyle();
      } else if (code === 1) {
        this.bold = true;
      } else if (code === 2) {
        this.dim = true;
      } else if (code === 3) {
        this.italic = true;
      } else if (code === 4) {
        this.underline = true;
      } else if (code === 7) {
        this.inverse = true;
      } else if (code === 22) {
        this.bold = false;
        this.dim = false;
      } else if (code === 23) {
        this.italic = false;
      } else if (code === 24) {
        this.underline = false;
      } else if (code === 27) {
        this.inverse = false;
      } else if (code >= 30 && code <= 37) {
        this.fg = { kind: "ansi", index: code - 30 };
      } else if (code === 39) {
        this.fg = undefined;
      } else if (code >= 40 && code <= 47) {
        this.bg = { kind: "ansi", index: code - 40 };
      } else if (code === 49) {
        this.bg = undefined;
      } else if (code >= 90 && code <= 97) {
        this.fg = { kind: "ansi", index: code - 90 + 8 };
      } else if (code >= 100 && code <= 107) {
        this.bg = { kind: "ansi", index: code - 100 + 8 };
      } else if (code === 38 || code === 48) {
        const isFg = code === 38;
        const mode = params[i + 1];
        if (mode === 5 && i + 2 < params.length) {
          const color = ansi256Color(params[i + 2]!);
          if (isFg) this.fg = color;
          else this.bg = color;
          i += 2;
        } else if (mode === 2 && i + 4 < params.length) {
          const color: TerminalColor = {
            kind: "rgb",
            r: clamp(params[i + 2]!, 0, 255),
            g: clamp(params[i + 3]!, 0, 255),
            b: clamp(params[i + 4]!, 0, 255),
          };
          if (isFg) this.fg = color;
          else this.bg = color;
          i += 4;
        }
      }
    }
  }

  private putPrintable(ch: string): void {
    if (this.active.pendingWrap) {
      this.active.pendingWrap = false;
      this.active.col = 0;
      this.lineFeed();
    }
    const line = this.active.grid[this.active.row]!;
    line[this.active.col] = {
      ch,
      fg: this.fg,
      bg: this.bg,
      bold: this.bold,
      dim: this.dim,
      italic: this.italic,
      underline: this.underline,
      inverse: this.inverse,
    };
    if (this.active.col + 1 >= this.active.cols) {
      this.active.pendingWrap = true;
    } else {
      this.active.col += 1;
    }
  }

  private lineFeed(): void {
    this.active.pendingWrap = false;
    if (this.active.row === this.active.scrollBottom) {
      this.scrollRegionUp(
        this.active.scrollTop,
        this.active.scrollBottom,
        1,
        !this.usingAlternate && this.active.scrollTop === 0,
      );
    } else if (this.active.row < this.active.rows - 1) {
      this.active.row += 1;
    }
  }

  private reverseIndex(): void {
    this.active.pendingWrap = false;
    if (this.active.row === this.active.scrollTop) {
      this.scrollRegionDown(this.active.scrollTop, this.active.scrollBottom, 1);
    } else if (this.active.row > 0) {
      this.active.row -= 1;
    }
  }

  private scrollRegionUp(
    top: number,
    bottom: number,
    lines: number,
    recordScrollback: boolean,
  ): void {
    const count = Math.min(lines, bottom - top + 1);
    for (let i = 0; i < count; i += 1) {
      const removed = this.active.grid.splice(top, 1)[0];
      if (recordScrollback && removed && this.maxScrollback > 0) {
        this.scrollback.push(removed);
        if (this.scrollback.length > this.maxScrollback) {
          this.scrollback.shift();
        }
      }
      this.active.grid.splice(bottom, 0, makeRow(this.active.cols, this.bg));
    }
  }

  private scrollRegionDown(top: number, bottom: number, lines: number): void {
    const count = Math.min(lines, bottom - top + 1);
    for (let i = 0; i < count; i += 1) {
      this.active.grid.splice(bottom, 1);
      this.active.grid.splice(top, 0, makeRow(this.active.cols, this.bg));
    }
  }

  private eraseDisplay(mode: number): void {
    if (mode === 0) {
      this.eraseLine(0);
      for (let r = this.active.row + 1; r < this.active.rows; r += 1) {
        this.active.grid[r] = makeRow(this.active.cols, this.bg);
      }
    } else if (mode === 1) {
      for (let r = 0; r < this.active.row; r += 1) {
        this.active.grid[r] = makeRow(this.active.cols, this.bg);
      }
      this.eraseLine(1);
    } else if (mode === 2 || mode === 3) {
      for (let r = 0; r < this.active.rows; r += 1) {
        this.active.grid[r] = makeRow(this.active.cols, this.bg);
      }
      if (mode === 3 && !this.usingAlternate) {
        this.scrollback = [];
      }
    }
  }

  private eraseLine(mode: number): void {
    const line = this.active.grid[this.active.row]!;
    if (mode === 0) {
      for (let c = this.active.col; c < this.active.cols; c += 1) {
        line[c] = emptyCell(this.bg);
      }
    } else if (mode === 1) {
      for (let c = 0; c <= this.active.col; c += 1) {
        line[c] = emptyCell(this.bg);
      }
    } else if (mode === 2) {
      this.active.grid[this.active.row] = makeRow(this.active.cols, this.bg);
    }
  }

  private saveCursor(): void {
    this.active.saved = {
      row: this.active.row,
      col: this.active.col,
      pendingWrap: this.active.pendingWrap,
      style: {
        fg: this.fg,
        bg: this.bg,
        bold: this.bold,
        dim: this.dim,
        italic: this.italic,
        underline: this.underline,
        inverse: this.inverse,
      },
    };
  }

  private restoreCursor(): void {
    const saved = this.active.saved;
    if (!saved) return;
    this.active.row = clamp(saved.row, 0, this.active.rows - 1);
    this.active.col = clamp(saved.col, 0, this.active.cols - 1);
    this.active.pendingWrap = saved.pendingWrap;
    this.fg = saved.style.fg;
    this.bg = saved.style.bg;
    this.bold = saved.style.bold;
    this.dim = saved.style.dim;
    this.italic = saved.style.italic;
    this.underline = saved.style.underline;
    this.inverse = saved.style.inverse;
  }
}
