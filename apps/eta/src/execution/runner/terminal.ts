import { Buffer } from "node:buffer";
import { randomUUID } from "node:crypto";
import { createConnection } from "node:net";
import {
  encodeFrame,
  EVENT,
  HELLO,
  jsonFrame,
  readFrames,
  RunnerRpcError,
  WELCOME,
} from "./framing";

const ATTACH = 8;
const SNAPSHOT = 9;
const OUTPUT = 10;
const RESIZED = 11;
const RESYNC = 12;
const TERMINAL_CLOSED = 15;
const ATTACH_ERROR = 16;
const SNAPSHOT_DATA = 18;
const ATTACH_ID = 1n;
const MAX_WIRE_FRAME = 1024 * 1024;
const MAX_SNAPSHOT = 1024 * 1024;
const MAX_RETAINED_BYTES = 256 * 1024;
const MAX_RETAINED_CHUNKS = 1024;
const MAX_OPEN_TERMINALS = 8;
const TERMINAL_IDLE_MS = 30_000;

export interface RunnerTerminalRead {
  cursor: number;
  data: string;
  reset: boolean;
  closed: boolean;
}

export interface RunnerTerminal {
  snapshot: string;
  cols: number;
  rows: number;
  read: (cursor: number) => RunnerTerminalRead;
  close: () => void;
}

export interface RunnerTerminalView {
  terminalId: string;
  taskId: string;
  sessionId: string;
  snapshot: string;
  cols: number;
  rows: number;
  cursor: number;
}

interface OpenTerminal {
  stream: RunnerTerminal;
  timer: ReturnType<typeof setTimeout>;
}

/** IDs are unguessable handles returned only to an authenticated wire caller. */
export class RunnerTerminalViews {
  private readonly openViews = new Map<string, OpenTerminal>();
  private opening = 0;
  private disposed = false;

  async open(
    taskId: string,
    sessionId: string,
    launch: () => Promise<RunnerTerminal>,
  ): Promise<RunnerTerminalView> {
    if (
      this.disposed ||
      this.openViews.size + this.opening >= MAX_OPEN_TERMINALS
    )
      throw new Error("no Runner terminal viewport is available");
    this.opening++;
    try {
      const stream = await launch();
      if (this.disposed) {
        stream.close();
        throw new Error("the Runner terminal viewport was closed");
      }
      const terminalId = randomUUID();
      this.openViews.set(terminalId, {
        stream,
        timer: this.expire(terminalId),
      });
      return {
        terminalId,
        taskId,
        sessionId,
        snapshot: stream.snapshot,
        cols: stream.cols,
        rows: stream.rows,
        cursor: 0,
      };
    } finally {
      this.opening--;
    }
  }

  read(terminalId: string, cursor: number): RunnerTerminalRead {
    const terminal = this.openViews.get(terminalId);
    if (terminal === undefined)
      throw new Error("Runner terminal viewport expired. Open it again.");
    const result = terminal.stream.read(cursor);
    if (result.closed) this.close(terminalId);
    else {
      clearTimeout(terminal.timer);
      terminal.timer = this.expire(terminalId);
    }
    return result;
  }

  close(terminalId: string): { closed: true } {
    const terminal = this.openViews.get(terminalId);
    if (terminal !== undefined) {
      this.openViews.delete(terminalId);
      clearTimeout(terminal.timer);
      terminal.stream.close();
    }
    return { closed: true };
  }

  dispose(): void {
    this.disposed = true;
    for (const terminalId of this.openViews.keys()) this.close(terminalId);
  }

  private expire(terminalId: string): ReturnType<typeof setTimeout> {
    return setTimeout(() => this.close(terminalId), TERMINAL_IDLE_MS).unref();
  }
}

interface Chunk {
  cursor: number;
  bytes: Buffer;
}

class TerminalOutput {
  private chunks: Chunk[] = [];
  private bytes = 0;
  private cursor = 0;
  private closed = false;
  private reset = false;
  private readonly disconnect: () => void;

  constructor(disconnect: () => void) {
    this.disconnect = disconnect;
  }

  append(bytes: Buffer): void {
    if (this.closed || bytes.length === 0) return;
    this.chunks.push({ cursor: ++this.cursor, bytes: Buffer.from(bytes) });
    this.bytes += bytes.length;
    while (
      this.bytes > MAX_RETAINED_BYTES ||
      this.chunks.length > MAX_RETAINED_CHUNKS
    ) {
      this.bytes -= this.chunks.shift()!.bytes.length;
    }
  }

  read(cursor: number): RunnerTerminalRead {
    if (!Number.isSafeInteger(cursor) || cursor < 0 || cursor > this.cursor)
      throw new Error("invalid Runner terminal cursor");
    const first = this.chunks[0]?.cursor ?? this.cursor + 1;
    if (cursor < first - 1) this.close(true);
    const data = this.reset
      ? ""
      : Buffer.concat(
          this.chunks
            .filter((chunk) => chunk.cursor > cursor)
            .map((chunk) => chunk.bytes),
        ).toString("base64");
    return {
      cursor: this.cursor,
      data,
      closed: this.closed,
      reset: this.reset,
    };
  }

  close(reset = false): void {
    this.reset ||= reset;
    if (this.closed) return;
    this.closed = true;
    this.disconnect();
  }
}

function attach(sessionId: string): Buffer {
  const id = Buffer.from(sessionId, "utf8");
  if (id.length === 0 || id.length > 256)
    throw new Error("invalid Runner terminal session ID");
  const payload = Buffer.allocUnsafe(10 + id.length);
  payload.writeBigUInt64LE(ATTACH_ID, 0);
  payload.writeUInt16LE(id.length, 8);
  id.copy(payload, 10);
  return encodeFrame(ATTACH, payload);
}

function invalid(message: string): never {
  throw new RunnerRpcError(message, "protocol");
}

function dimensions(payload: Buffer): { cols: number; rows: number } {
  const activity = payload[24];
  if (activity !== 0 && activity !== 1)
    invalid("invalid Runner terminal snapshot activity");
  const offset = activity === 0 ? 25 : 57;
  if (payload.length <= offset + 16)
    invalid("incomplete Runner terminal snapshot header");
  const cols = payload.readUInt16LE(offset);
  const rows = payload.readUInt16LE(offset + 2);
  if (cols === 0 || rows === 0) invalid("invalid Runner terminal dimensions");
  return { cols, rows };
}

function finalChunk(payload: Buffer, offset: number): boolean {
  const last = payload[offset];
  if (last !== 0 && last !== 1) invalid("invalid Runner terminal data chunk");
  return last === 1;
}

/** One connection per viewport. Its only outgoing terminal operation is ATTACH. */
export async function attachRunnerTerminal(
  path: string,
  sessionId: string,
  timeoutMs: number,
): Promise<RunnerTerminal> {
  const request = attach(sessionId);
  return await new Promise((resolve, reject) => {
    const socket = createConnection({ path });
    const output = new TerminalOutput(() => socket.destroy());
    let greeted = false;
    let ready = false;
    let viewport: { cols: number; rows: number } | undefined;
    let snapshot: Buffer[] = [];
    let snapshotBytes = 0;
    const timer = setTimeout(() => {
      fail(new RunnerRpcError("Runner terminal attach timed out", "transport"));
    }, timeoutMs);

    function fail(error: unknown) {
      clearTimeout(timer);
      output.close(ready);
      if (!ready) reject(error);
    }

    const receive = readFrames(MAX_WIRE_FRAME, (kind, payload) => {
      if (!greeted) {
        if (kind !== WELCOME) invalid("Runner terminal handshake was rejected");
        greeted = true;
        socket.write(request);
        return;
      }
      if (kind === EVENT) return;
      if (payload.length < 8 || payload.readBigUInt64LE(0) !== ATTACH_ID)
        invalid("Runner sent data for a different terminal attachment");

      switch (kind) {
        case SNAPSHOT:
          if (viewport !== undefined)
            invalid("duplicate Runner terminal snapshot");
          viewport = dimensions(payload);
          return;
        case SNAPSHOT_DATA: {
          if (viewport === undefined || ready)
            invalid("unexpected Runner terminal snapshot data");
          const last = finalChunk(payload, 8);
          const bytes = payload.subarray(9);
          snapshotBytes += bytes.length;
          if (
            snapshotBytes > MAX_SNAPSHOT ||
            snapshot.length >= MAX_RETAINED_CHUNKS
          )
            invalid("Runner terminal snapshot exceeds the viewport limit");
          snapshot.push(Buffer.from(bytes));
          if (last) {
            clearTimeout(timer);
            ready = true;
            resolve({
              ...viewport,
              snapshot: Buffer.concat(snapshot, snapshotBytes).toString(
                "base64",
              ),
              read: (cursor) => output.read(cursor),
              close: () => output.close(),
            });
            snapshot = [];
          }
          return;
        }
        case OUTPUT:
          if (!ready)
            invalid("Runner terminal output arrived before its snapshot");
          finalChunk(payload, 16);
          output.append(payload.subarray(17));
          return;
        case RESIZED:
        case RESYNC:
        case TERMINAL_CLOSED:
          if (!ready) invalid("Runner terminal closed before its snapshot");
          output.close(kind !== TERMINAL_CLOSED);
          return false;
        case ATTACH_ERROR:
          throw new RunnerRpcError(
            payload.subarray(8).toString("utf8"),
            "remote",
          );
        default:
          invalid("unexpected Runner terminal frame");
      }
    });

    socket.once("connect", () => {
      socket.write(jsonFrame(HELLO, { exe_sha256: "", client: "cli" }));
    });
    socket.once("error", (error) => fail(error));
    socket.once("close", () => {
      if (ready) output.close();
      else
        fail(new RunnerRpcError("Runner terminal disconnected", "transport"));
    });
    socket.on("data", (chunk) => {
      try {
        receive(chunk);
      } catch (error) {
        fail(error);
      }
    });
  });
}
