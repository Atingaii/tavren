import type { RunnerTerminal } from "./terminal";
import { createConnection } from "node:net";
import { isAbsolute } from "node:path";
import {
  EVENT,
  HELLO,
  jsonFrame,
  MAX_FRAME,
  readFrames,
  RunnerRpcError,
  WELCOME,
} from "./framing";
import { attachRunnerTerminal } from "./terminal";

const REQUEST = 5;
const RESPONSE = 6;
const REQUEST_ERROR = 19;

export type RunnerMethod =
  | "app_version"
  | "crew_get"
  | "crew_list"
  | "mission_feed"
  | "mission_list"
  | "mission_list_archived"
  | "mission_post_impl"
  | "mission_start_impl_with_size"
  | "mission_status"
  | "mission_stop_impl"
  | "workbench_resume_member";

export interface RunnerTransport {
  call: (method: RunnerMethod, args: object) => Promise<unknown>;
  attachTerminal?: (sessionId: string) => Promise<RunnerTerminal>;
}

export function record(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value))
    throw new RunnerRpcError("unexpected Runner response object", "protocol");
  return value as Record<string, unknown>;
}

/** One bounded request per local Runner socket connection. No CLI invocation or automatic daemon start. */
export class RunnerSocket implements RunnerTransport {
  private readonly path: string;
  private readonly timeoutMs: number;

  constructor(path: string, timeoutMs = 30_000) {
    if (!isAbsolute(path))
      throw new Error("Runner requires an absolute local socket path");
    this.path = path;
    this.timeoutMs = timeoutMs;
  }

  attachTerminal(sessionId: string): Promise<RunnerTerminal> {
    return attachRunnerTerminal(
      this.path,
      sessionId,
      Math.min(this.timeoutMs, 5000),
    );
  }

  async call(method: RunnerMethod, args: object): Promise<unknown> {
    const request = jsonFrame(REQUEST, { id: 1, request: { [method]: args } });
    return await new Promise((resolve, reject) => {
      const socket = createConnection({ path: this.path });
      const timer = setTimeout(() => {
        fail(
          new RunnerRpcError("Runner request deadline exceeded", "transport"),
        );
      }, this.timeoutMs);
      let greeted = false;

      function end() {
        clearTimeout(timer);
        socket.destroy();
      }
      function fail(error: unknown) {
        end();
        reject(error);
      }
      function invalid(message: string): never {
        throw new RunnerRpcError(message, "protocol");
      }

      socket.once("connect", () => {
        socket.write(jsonFrame(HELLO, { exe_sha256: "", client: "cli" }));
      });
      socket.once("error", (error) => {
        fail(new RunnerRpcError(error.message, "transport"));
      });
      socket.once("end", () => {
        fail(
          new RunnerRpcError(
            "Runner disconnected before replying",
            "transport",
          ),
        );
      });
      const receive = readFrames(MAX_FRAME, (kind, bytes) => {
        if (kind === EVENT && greeted) return;
        const payload = record(JSON.parse(bytes.toString("utf8")));
        if (!greeted) {
          if (kind !== WELCOME || typeof payload.pid !== "number")
            invalid("Runner socket handshake was rejected");
          greeted = true;
          socket.write(request);
          return;
        }
        if (payload.id !== 1) invalid("Runner replied to a different request");
        if (kind === REQUEST_ERROR)
          invalid(
            typeof payload.message === "string"
              ? payload.message
              : "Runner rejected the request format",
          );
        if (kind !== RESPONSE) invalid("unexpected Runner response frame");
        const result = record(record(payload.response)[method]);
        if ("Err" in result) {
          const message = record(result.Err).message;
          throw new RunnerRpcError(
            typeof message === "string"
              ? message
              : "Runner rejected the request",
            "remote",
          );
        }
        if (!("Ok" in result)) invalid("Runner response has no result");
        end();
        resolve(result.Ok);
        return false;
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
}
