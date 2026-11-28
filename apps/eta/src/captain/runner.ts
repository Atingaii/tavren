import type { RunnerExecutionService } from "../execution/runner";
import type { RunnerTaskLaunch } from "../execution/runner/plugin";
import type { WorkbenchPolicies } from "../policies/workbench";
import type { SessionHooks } from "../session-hooks";
import { createHash } from "node:crypto";
import { defineTool, text, toKernelTool, toolError } from "@eta/harness";
import { Type } from "typebox";

const operationId = (taskId: string, requestId: string, operation: string) =>
  createHash("sha256")
    .update(JSON.stringify([taskId, requestId, operation]))
    .digest("hex");

export function runnerCaptainTools(options: {
  runner: RunnerExecutionService;
  policy: WorkbenchPolicies;
  projectOfTask: (taskId: string) => string | null | undefined;
  resolveLaunch: (taskId: string) => Promise<RunnerTaskLaunch>;
  captainId: () => string | undefined;
}): NonNullable<SessionHooks["sessionTools"]> {
  function authorized(taskId: string): void {
    const projectId = options.projectOfTask(taskId);
    if (projectId == null || !options.policy.get(projectId).runnerDelegation)
      throw new Error(
        "Captain does not have Runner delegation for this project.",
      );
  }

  async function execute(action: () => Promise<unknown>) {
    try {
      const result = (await action()) ?? null;
      return text(JSON.stringify(result), result);
    } catch (error) {
      return toolError(error instanceof Error ? error.message : String(error));
    }
  }

  const contextOf = () => undefined;
  const tools = [
    toKernelTool(
      defineTool({
        name: "list_runner_crews",
        description:
          "List the configured Runner Crews available for collaborative tasks.",
        parameters: Type.Object({}),
        execute: async () => await execute(() => options.runner.listCrews()),
      }),
      contextOf,
    ),
    toKernelTool(
      defineTool({
        name: "read_runner_task",
        description:
          "Inspect a task's existing Runner Mission, member sessions, and recent execution operations.",
        parameters: Type.Object({ taskId: Type.String() }),
        execute: async ({ taskId }) =>
          await execute(() => options.runner.inspect(taskId)),
      }),
      contextOf,
    ),
    toKernelTool(
      defineTool({
        name: "assign_runner_task",
        description:
          "Delegate an existing worktree task to a Runner Crew under the project's policy. Inspect any existing Mission before assigning new work.",
        parameters: Type.Object({
          taskId: Type.String(),
          crewId: Type.String(),
        }),
        execute: async ({ taskId, crewId }) =>
          await execute(async () => {
            authorized(taskId);
            return await options.runner.start({
              ...(await options.resolveLaunch(taskId)),
              crewId,
            });
          }),
      }),
      contextOf,
    ),
    toKernelTool(
      defineTool({
        name: "capture_runner_delivery",
        description:
          "Capture the settled Runner Mission's exact member identities and clean Git commit as execution proof. Use the proof ID when selecting a candidate for a linked requirement.",
        parameters: Type.Object({
          taskId: Type.String(),
          repositoryId: Type.String(),
        }),
        execute: async ({ taskId, repositoryId }) =>
          await execute(async () => {
            authorized(taskId);
            return await options.runner.captureDelivery(taskId, repositoryId);
          }),
      }),
      contextOf,
    ),
    toKernelTool(
      defineTool({
        name: "resume_runner_task",
        description:
          "Recover the existing Runner Mission and its saved member sessions. An optional follow-up is delivered only after the recovery is confirmed. Use one requestId across retries of the same request.",
        parameters: Type.Object({
          taskId: Type.String(),
          requestId: Type.String(),
          input: Type.Optional(Type.String()),
        }),
        execute: async ({ taskId, requestId, input }) =>
          await execute(async () => {
            authorized(taskId);
            const id = operationId(taskId, requestId, "resume");
            const resumed = await options.runner.resume(taskId, id);
            if (
              input?.trim() &&
              resumed.operations.some(
                (entry) => entry.id === id && entry.state === "confirmed",
              )
            )
              return await options.runner.post(taskId, {
                requestId: operationId(taskId, requestId, "input"),
                text: input,
              });
            return resumed;
          }),
      }),
      contextOf,
    ),
  ];
  return ({ meta }) =>
    meta.agentId !== undefined && meta.agentId === options.captainId()
      ? tools
      : [];
}
