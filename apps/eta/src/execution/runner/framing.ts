import { Buffer } from "node:buffer";

export const HELLO = 1;
export const WELCOME = 2;
export const EVENT = 7;
export const MAX_FRAME = 64 * 1024 * 1024;

export class RunnerRpcError extends Error {
  readonly kind: "transport" | "remote" | "protocol";

  constructor(message: string, kind: "transport" | "remote" | "protocol") {
    super(message);
    this.name = "RunnerRpcError";
    this.kind = kind;
  }
}

export function encodeFrame(kind: number, payload: Buffer): Buffer {
  if (payload.length + 1 > MAX_FRAME)
    throw new Error("Runner request is too large");
  const frame = Buffer.allocUnsafe(5 + payload.length);
  frame.writeUInt32LE(payload.length + 1, 0);
  frame.writeUInt8(kind, 4);
  payload.copy(frame, 5);
  return frame;
}

export function jsonFrame(kind: number, input: object): Buffer {
  return encodeFrame(kind, Buffer.from(JSON.stringify(input), "utf8"));
}

export function readFrames(
  maximumLength: number,
  consume: (kind: number, payload: Buffer) => boolean | void,
): (chunk: Buffer) => void {
  let pending: Buffer = Buffer.alloc(0);
  return (chunk) => {
    pending = pending.length === 0 ? chunk : Buffer.concat([pending, chunk]);
    while (pending.length >= 5) {
      const length = pending.readUInt32LE(0);
      if (length < 1 || length > maximumLength)
        throw new RunnerRpcError("invalid Runner frame length", "protocol");
      if (pending.length < length + 4) return;
      const kind = pending.readUInt8(4);
      const payload = pending.subarray(5, length + 4);
      pending = pending.subarray(length + 4);
      if (consume(kind, payload) === false) {
        pending = Buffer.alloc(0);
        return;
      }
    }
  };
}
