import type { RunnerExecutionService } from "./index";
import { Args, productPlugin, publish } from "../../wire";
import { RunnerTerminalViews } from "./terminal";

export interface RunnerTaskLaunch {
  taskId: string;
  title: string;
  goal: string;
  workspace: string;
}

interface RunnerPluginOptions {
  service: RunnerExecutionService | undefined;
  resolveLaunch: (
    taskId: string,
  ) => RunnerTaskLaunch | Promise<RunnerTaskLaunch>;
}

/** Runner receives the workspace resolved by Eta. The browser never selects an OS path. */
export function runnerExecutionPlugin(
  options: RunnerPluginOptions,
  applied: () => void,
) {
  function configured() {
    if (options.service === undefined)
      throw new Error("Runner is not configured for this Eta host");
    return options.service;
  }

  return productPlugin(
    "runner",
    ({ wire }) => {
      const terminals = new RunnerTerminalViews();
      const handler = (
        action: string,
        call: (args: Args) => unknown | Promise<unknown>,
      ) =>
        wire.handle("runner", action, async (frame) => ({
          result: (await call(new Args(frame))) ?? null,
        }));
      const off = [
        publish(
          wire,
          "runner",
          { status: () => ({ configured: options.service !== undefined }) },
          { eager: true },
        ),
        handler("listCrews", () => configured().listCrews()),
        handler("captureDelivery", (args) =>
          configured().captureDelivery(
            args.string("taskId"),
            args.string("repositoryId"),
          ),
        ),
        handler("inspect", (args) =>
          options.service?.inspect(args.string("taskId")),
        ),
        handler("start", async (args) => {
          const runner = configured();
          const crewId = args.string("crewId");
          return await runner.start({
            ...(await options.resolveLaunch(args.string("taskId"))),
            crewId,
          });
        }),
        handler("reconcile", (args) =>
          configured().reconcile(args.string("taskId")),
        ),
        handler("resume", (args) =>
          configured().resume(args.string("taskId"), args.string("requestId")),
        ),
        handler("post", (args) =>
          configured().post(args.string("taskId"), {
            requestId: args.string("requestId"),
            text: args.string("text"),
            to: args.strings("to"),
          }),
        ),
        handler("stop", (args) =>
          configured().stop(args.string("taskId"), args.string("requestId")),
        ),
        handler("feed", (args) => {
          const offset = args.optionalInteger("offset");
          const limit = args.optionalInteger("limit");
          return configured().feed(args.string("taskId"), {
            ...(offset === undefined ? {} : { offset }),
            ...(limit === undefined ? {} : { limit }),
          });
        }),
        handler("openTerminal", (args) => {
          const taskId = args.string("taskId");
          const sessionId = args.string("sessionId");
          return terminals.open(taskId, sessionId, () =>
            configured().attachTerminal(taskId, sessionId),
          );
        }),
        handler("readTerminal", (args) =>
          terminals.read(args.string("terminalId"), args.integer("cursor")),
        ),
        handler("closeTerminal", (args) =>
          terminals.close(args.string("terminalId")),
        ),
      ];
      return () => {
        terminals.dispose();
        off.forEach((unregister) => unregister());
      };
    },
    applied,
  );
}
