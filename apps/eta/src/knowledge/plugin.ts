import type { WorkbenchEventStore } from "../workbench-events/store";
import type { KnowledgeGitMirror } from "./git-mirror";
import type { dreamingModels } from "./model";
import type { DreamingScheduler } from "./scheduler";
import type { KnowledgeService } from "./service";
import { parseSchedule } from "../routines/schedule";
import { Args, productPlugin } from "../wire";
import { dreamKind } from "./validation";

interface KnowledgePluginDeps {
  knowledge: KnowledgeService;
  events: WorkbenchEventStore;
  models?: ReturnType<typeof dreamingModels> | undefined;
  scheduler?: DreamingScheduler | undefined;
  publisher?: KnowledgeGitMirror | undefined;
}

export function knowledgePlugin(
  deps: KnowledgePluginDeps,
  applied: () => void,
) {
  const { knowledge, scheduler, events, publisher } = deps;
  return productPlugin(
    "knowledge",
    ({ wire }) => {
      const offs = [
        wire.handle("knowledge", "list", (call) => {
          const args = new Args(call);
          return {
            result: {
              entries: knowledge.current(
                args.string("projectId"),
                args.optionalString("search"),
                args.optionalInteger("limit"),
              ),
            },
          };
        }),
        wire.handle("knowledge", "history", (call) => {
          const args = new Args(call);
          return {
            result: {
              revisions: knowledge.history(
                args.string("projectId"),
                args.string("slug"),
                args.optionalInteger("limit"),
              ),
            },
          };
        }),
        wire.handle("knowledge", "sources", (call) => {
          const args = new Args(call);
          return {
            result: {
              sources: knowledge.sources(
                args.string("projectId"),
                args.optionalInteger("limit"),
              ),
            },
          };
        }),
        wire.handle("knowledge", "source", (call) => {
          const args = new Args(call);
          return {
            result: {
              source:
                knowledge.source(
                  args.string("projectId"),
                  args.string("sourceId"),
                ) ?? null,
            },
          };
        }),
        wire.handle("knowledge", "addSource", (call) => {
          const args = new Args(call);
          return {
            result: {
              source: knowledge.addSource({
                projectId: args.string("projectId"),
                title: args.string("title"),
                origin: args.string("origin"),
                sourceVersion: args.string("sourceVersion"),
                body: args.string("body"),
              }),
            },
          };
        }),
        wire.handle("knowledge", "candidates", (call) => {
          const args = new Args(call);
          return {
            result: {
              candidates: knowledge.candidates(
                args.string("projectId"),
                args.optionalInteger("limit"),
              ),
            },
          };
        }),
        wire.handle("knowledge", "propose", (call) => {
          const args = new Args(call);
          const raw = call.args as Record<string, unknown>;
          const eventSequences = raw.eventSequences ?? [];
          if (
            !Array.isArray(eventSequences) ||
            !eventSequences.every((n: unknown) => Number.isSafeInteger(n))
          )
            throw new Error("eventSequences must be a list of integers");
          return {
            result: {
              candidate: knowledge.propose(args.string("projectId"), {
                slug: args.string("slug"),
                title: args.string("title"),
                body: args.string("body"),
                rationale: args.string("rationale"),
                sourceIds: args.strings("sourceIds"),
                eventSequences,
              }),
            },
          };
        }),
        wire.handle("knowledge", "publish", (call) => {
          const args = new Args(call);
          const entry = knowledge.publish(
            args.string("projectId"),
            args.string("candidateId"),
            args.optionalString("note"),
          );
          publisher?.kick();
          return { result: { entry } };
        }),
        wire.handle("knowledge", "reject", (call) => {
          const args = new Args(call);
          return {
            result: {
              candidate: knowledge.reject(
                args.string("projectId"),
                args.string("candidateId"),
                args.optionalString("note"),
              ),
            },
          };
        }),
        wire.handle("knowledge", "rollback", (call) => {
          const args = new Args(call);
          const entry = knowledge.rollback(
            args.string("projectId"),
            args.string("slug"),
            args.integer("version"),
            args.integer("expectedVersion"),
          );
          publisher?.kick();
          return { result: { entry } };
        }),
        wire.handle("knowledge", "activity", (call) => {
          const args = new Args(call);
          return {
            result: {
              events: events.after(
                args.string("projectId"),
                args.optionalInteger("after"),
                args.optionalInteger("limit"),
              ),
            },
          };
        }),
        wire.handle("knowledge", "retrospective", (call) => {
          const args = new Args(call);
          return {
            result: knowledge.retrospective(
              args.string("projectId"),
              args.optionalInteger("from"),
              args.optionalInteger("to"),
            ),
          };
        }),
        wire.handle("knowledge", "status", (call) => {
          const args = new Args(call);
          const projectId = args.string("projectId");
          return {
            result: {
              available: scheduler?.available() ?? false,
              model: deps.models?.current() ?? null,
              schedules: knowledge.schedules(projectId),
              runs: knowledge.dreamRuns(projectId),
              gitCheckpoint: publisher?.checkpoint(projectId) ?? null,
            },
          };
        }),
        wire.handle("knowledge", "setDreamingModel", (call) => {
          const model = new Args(call).nullableString("model");
          if (model === undefined || !deps.models)
            throw new Error(
              "Provide a model service ID or null to follow Captain",
            );
          deps.models.select(model);
          scheduler?.kick();
          return { result: { model: deps.models.current() ?? null } };
        }),
        wire.handle("knowledge", "configure", (call) => {
          const args = new Args(call);
          const raw = call.args as Record<string, unknown>;
          const schedule = knowledge.configure({
            projectId: args.string("projectId"),
            kind: dreamKind(args.string("kind")),
            schedule: parseSchedule(raw.schedule),
            timezone: args.string("timezone"),
            enabled: args.optionalBoolean("enabled") ?? false,
          });
          scheduler?.kick();
          return { result: { schedule } };
        }),
        wire.handle("knowledge", "run", (call) => {
          const args = new Args(call);
          if (scheduler?.available() !== true)
            throw new Error(
              "Choose a model service for Dreaming before running it",
            );
          const schedule = knowledge.requestRun(
            args.string("projectId"),
            dreamKind(args.string("kind")),
          );
          scheduler.kick();
          return { result: { schedule } };
        }),
        wire.handle("knowledge", "sync", async () => {
          if (publisher === undefined)
            throw new Error("engineering-home sync is not configured");
          return { result: { synced: await publisher.sync() } };
        }),
      ];
      scheduler?.start();
      publisher?.start();
      return async () => {
        for (const off of offs) off();
        await Promise.all([scheduler?.stop(), publisher?.stop()]);
      };
    },
    applied,
  );
}
