import type {
  BoardTaskDetail,
  RequirementArgs,
  RequirementResults,
  RequirementSummary,
} from "@eta/client-contracts";
import type { Client } from "./support/client";
import { Buffer } from "node:buffer";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { connect, until } from "./support/client";
import { tempDir, testHost } from "./support/host";
import { call, say, scriptedModels } from "./support/models";
import { world } from "./support/world";

const wire =
  (client: Client) =>
  async <K extends keyof RequirementArgs>(
    action: K,
    args: RequirementArgs[K],
  ): Promise<RequirementResults[K]> =>
    (await client.call("requirements", action, args)) as RequirementResults[K];

function git(dir: string, ...args: string[]): string {
  return execFileSync(
    "git",
    ["-c", "user.email=test@example.com", "-c", "user.name=test", ...args],
    { cwd: dir, encoding: "utf8" },
  ).trim();
}

describe("the requirements target", () => {
  it("preserves specifications and documents with provenance across a restart", async () => {
    const dataDir = await tempDir("eta-requirement-data-");
    const w = await world({ dataDir, tasks: { runs: false } });
    const project = await w.project();
    const use = wire(w.client);
    const hello = await w.client.hello();
    expect(hello.state.requirements?.sections.list).toEqual([]);
    w.client.subscribe("requirements");
    const initial = await use("create", {
      projectId: project.id,
      title: "Withdrawal and re-review",
      spec: "# Scope\nApproved activities may be withdrawn.",
      items: [{ title: "Authorized operator can withdraw" }],
    });
    expect(initial).toMatchObject({
      projectId: project.id,
      status: "draft",
      currentRevision: 1,
      acceptance: { met: 0, total: 1 },
    });
    await until(
      () =>
        w.client.section<RequirementSummary[]>("requirements", "list")?.[0]
          ?.id === initial.id,
    );
    const target = { requirementId: initial.id, expectedRevision: 1 };
    const source = {
      ...target,
      title: "Product PRD",
      kind: "source" as const,
      source: "https://product.example.invalid/approval",
      mediaType: "text/markdown",
    };
    const original = "# PRD\r\n原始版本\n";
    const first = await use("putDocument", {
      ...source,
      sourceVersion: "original",
      content: { encoding: "utf8", data: original },
    });
    expect(first).toMatchObject({
      version: 1,
      revision: 1,
      size: Buffer.byteLength(original),
      sha256: createHash("sha256").update(original).digest("hex"),
    });
    const revised = await use("revise", {
      ...target,
      title: initial.title,
      spec: "# Scope\nRequire a notice after withdrawal.",
      changeNote: "Add notification.",
    });
    expect(revised.items[0]?.id).toBe(initial.items[0]?.id);
    await expect(
      use("putDocument", {
        ...source,
        documentId: first.documentId,
        expectedVersion: 1,
        content: { encoding: "utf8", data: "stale request" },
      }),
    ).rejects.toThrow(/requirement revision changed/);
    const second = await use("putDocument", {
      ...source,
      expectedRevision: 2,
      documentId: first.documentId,
      expectedVersion: 1,
      sourceVersion: "updated",
      content: { encoding: "utf8", data: "产品规格更新" },
    });
    expect(second).toMatchObject({ version: 2, revision: 2, kind: "source" });
    await expect(
      use("putDocument", {
        ...source,
        expectedRevision: 2,
        documentId: first.documentId,
        expectedVersion: 1,
        content: { encoding: "utf8", data: "another writer" },
      }),
    ).rejects.toThrow(/document version changed/);
    const derivedFrom = { documentId: first.documentId, version: 1 };
    await use("putDocument", {
      ...source,
      title: "Evidence attachment",
      kind: "engineering",
      expectedRevision: 2,
      mediaType: "application/octet-stream",
      content: { encoding: "base64", data: "AAEC/w==" },
      derivedFrom,
    });
    w.client.close();
    await w.host.close();

    const restarted = await testHost({ dataDir, tasks: { runs: false } });
    const client = await connect(`ws://127.0.0.1:${restarted.port}/ws`);
    const reread = wire(client);
    await client.hello();
    try {
      const restored = await reread("get", { requirementId: initial.id });
      expect(restored.documents).toHaveLength(3);
      expect(restored.documents).toContainEqual(
        expect.objectContaining({ derivedFrom }),
      );
      const past = await reread("get", {
        requirementId: initial.id,
        revision: 1,
      });
      expect(past.revision.spec).toBe(initial.revision.spec);
      expect(past.documents).toEqual([first]);
      expect(
        await reread("getDocument", {
          requirementId: initial.id,
          documentId: first.documentId,
          version: 1,
        }),
      ).toEqual({
        document: first,
        content: { encoding: "utf8", data: original },
      });
      const attachment = restored.documents.find(
        (document) => document.kind === "engineering",
      )!;
      expect(
        (
          await reread("getDocument", {
            requirementId: initial.id,
            documentId: attachment.documentId,
            version: 1,
          })
        ).content,
      ).toEqual({ encoding: "base64", data: "AAEC/w==" });
      const events = restarted.db
        .query<{ type: string; payload_json: string }, [string]>(
          "SELECT type, payload_json FROM workbench_event WHERE requirement_id = ? ORDER BY sequence",
        )
        .all(initial.id);
      expect(events.map((event) => event.type)).toEqual([
        "requirement.created",
        "document.version_added",
        "requirement.revised",
        "document.version_added",
        "document.version_added",
      ]);
      expect(events.map((event) => event.payload_json).join("")).not.toContain(
        "原始版本",
      );
    } finally {
      client.close();
    }
  });

  it("accepts a real Task Run only against the selected commit and preserves revoked delivery evidence", async () => {
    const { models } = scriptedModels((request) => {
      if (
        request.tools.includes("finish_task") &&
        request.lastRole !== "toolResult"
      )
        return call("finish_task", { summary: "The tests passed." });
      return say("Completed.");
    });
    const w = await world({ models, captain: false });
    const primary = await w.project();
    const repoPath = await tempDir("eta-requirement-repo-");
    git(repoPath, "init", "-q");
    git(repoPath, "commit", "-q", "--allow-empty", "-m", "base");
    const shaA = git(repoPath, "rev-parse", "HEAD");
    const projectRepo = await w.project({ path: repoPath });
    const developer = await w.agent("Developer");
    const group = await w.group(projectRepo.id, [developer.id], "notification");
    const {
      tasks: [task],
    } = (await w.client.call("tasks", "create", {
      conversationId: group.id,
      workspace: "local",
      status: "backlog",
      tasks: [{ title: "Test the notification", assignee: developer.id }],
    })) as { tasks: [BoardTaskDetail] };
    const use = wire(w.client);
    const made = await use("create", {
      projectId: primary.id,
      title: "Notification workflow",
      spec: "Notify when an approval is reopened.",
      items: [{ title: "A notification arrives after reopening" }],
    });
    const target = { requirementId: made.id, expectedRevision: 1 };
    const acceptanceId = made.items[0]!.id;
    await expect(
      use("linkTask", { ...target, taskId: task.id }),
    ).rejects.toThrow(/repository is not linked/);
    expect(
      await use("addRepository", {
        projectId: primary.id,
        repositoryId: projectRepo.id,
      }),
    ).toEqual(
      expect.arrayContaining([expect.objectContaining({ id: projectRepo.id })]),
    );
    await use("linkTask", { ...target, taskId: task.id });
    await use("linkCriterion", { ...target, acceptanceId, taskId: task.id });
    await w.client.call("tasks", "update", { taskId: task.id, status: "todo" });
    await until(
      () =>
        w.host.product.board.detail(task.id)?.runs[0]?.status === "completed",
    );
    const firstRun = w.host.product.board.detail(task.id)!.runs[0]!;
    expect(firstRun.commitSha).toBe(shaA);
    await use("setStatus", { ...target, status: "in_review" });
    await expect(use("accept", { ...target, note: "Ready" })).rejects.toThrow(
      /passing evidence/,
    );
    await expect(
      use("setCandidate", {
        ...target,
        repositoryId: projectRepo.id,
        commitSha: "0".repeat(40),
      }),
    ).rejects.toThrow(/commit does not exist/);
    await use("setCandidate", {
      ...target,
      repositoryId: projectRepo.id,
      commitSha: shaA,
    });
    const ci = (await w.client.call("integrations", "create", {
      projectId: primary.id,
      kind: "ci",
      title: "Notification checks",
      externalProjectKey: "notification",
    })) as { source: { id: string }; token: string };
    const claim = {
      ...target,
      taskId: task.id,
      acceptanceId,
      runId: firstRun.id,
      repositoryId: projectRepo.id,
      commitSha: shaA,
      checkId: "notification-integration",
      kind: "test" as const,
      verdict: "passed" as const,
      summary: "Integration checks passed against the selected commit.",
      source: `integration.ci.${ci.source.id}`,
    };
    await expect(
      use("recordEvidence", { ...claim, runId: "wrong-run" }),
    ).rejects.toThrow(/executor run/);
    const check = await fetch(
      `http://127.0.0.1:${w.host.port}/api/workbench/events`,
      {
        method: "POST",
        headers: {
          authorization: `Bearer ${ci.token}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({
          eventId: "notification-first-check",
          type: "check.completed",
          externalProjectKey: "notification",
          data: { evidence: claim },
        }),
      },
    );
    expect(check.status).toBe(202);
    const verified = await use("get", { requirementId: made.id });
    expect(verified.evidence).toHaveLength(1);
    const oldProof = verified.evidence[0]!;
    expect(oldProof).toMatchObject({
      runId: firstRun.id,
      commitSha: shaA,
      source: claim.source,
    });
    expect(await use("recordEvidence", claim)).toEqual(oldProof);
    await expect(
      use("recordEvidence", { ...claim, verdict: "failed" }),
    ).rejects.toThrow(/immutable evidence/);
    git(repoPath, "commit", "-q", "--allow-empty", "-m", "update");
    const shaB = git(repoPath, "rev-parse", "HEAD");
    expect(
      (
        await use("setCandidate", {
          ...target,
          repositoryId: projectRepo.id,
          commitSha: shaB,
        })
      ).items[0]?.state,
    ).toBe("pending");
    await expect(use("recordEvidence", claim)).rejects.toThrow(
      /must match the current Git candidate/,
    );
    await expect(
      use("recordEvidence", { ...claim, commitSha: shaB }),
    ).rejects.toThrow(/run did not record this clean Git commit/);
    await expect(
      use("accept", { ...target, note: "Still stale" }),
    ).rejects.toThrow(/passing evidence/);
    await w.client.call("tasks", "rerun", { taskId: task.id });
    await until(
      () =>
        w.host.product.board.detail(task.id)?.runs[1]?.status === "completed",
    );
    const secondRun = w.host.product.board.detail(task.id)!.runs[1]!;
    expect(secondRun.commitSha).toBe(shaB);
    const activeClaim = { ...claim, runId: secondRun.id, commitSha: shaB };
    const proof = await use("recordEvidence", activeClaim);
    const delivery = await use("accept", {
      ...target,
      note: "Reviewed revision 1.",
    });
    expect(delivery.evidenceIds).toEqual([proof.id]);
    expect(delivery.candidates).toEqual([
      expect.objectContaining({
        repositoryId: projectRepo.id,
        commitSha: shaB,
      }),
    ]);
    await expect(
      use("putDocument", {
        ...target,
        title: "Revised source after acceptance",
        kind: "source",
        source: "product:updated",
        mediaType: "text/plain",
        content: { encoding: "utf8", data: "A different product scope." },
      }),
    ).rejects.toThrow(/revise the requirement/);
    await expect(
      use("revise", {
        ...target,
        title: made.title,
        spec: "Different rule.",
        changeNote: "Changed the criterion.",
        items: [{ id: acceptanceId, title: "Send two notifications" }],
        carryEvidenceFor: [acceptanceId],
      }),
    ).rejects.toThrow(/unchanged acceptance criteria/);
    const revised = await use("revise", {
      ...target,
      title: made.title,
      spec: "Use an accessible notification label.",
      changeNote: "Title copy only, the delivery criterion is unchanged.",
      carryEvidenceFor: [acceptanceId],
    });
    const current = { requirementId: made.id, expectedRevision: 2 };
    expect(revised).toMatchObject({
      currentRevision: 2,
      status: "in_progress",
      acceptance: { met: 1, total: 1 },
    });
    const carried = revised.evidence[0]!;
    expect(carried).toMatchObject({ carriedFrom: proof.id, revision: 2 });
    await use("setStatus", { ...current, status: "in_review" });
    const secondDelivery = await use("accept", {
      ...current,
      note: "Reviewed revised scope.",
    });
    expect(secondDelivery.evidenceIds).toEqual([carried.id]);
    await use("revokeEvidence", {
      requirementId: made.id,
      evidenceId: proof.id,
      reason: "CI report withdrawn.",
    });
    const afterRevoke = await use("get", { requirementId: made.id });
    expect(afterRevoke.status).toBe("in_review");
    expect(afterRevoke.items[0]?.state).toBe("pending");
    expect(afterRevoke.deliveries).toEqual([secondDelivery, delivery]);
    expect(afterRevoke.evidence[0]?.revoked?.reason).toBe(
      "CI report withdrawn.",
    );
    expect(
      (await use("get", { requirementId: made.id, revision: 1 })).evidence,
    ).toContainEqual(oldProof);
    await writeFile(join(repoPath, "not-tested.txt"), "uncommitted output");
    await w.client.call("tasks", "rerun", { taskId: task.id });
    await until(
      () =>
        w.host.product.board.detail(task.id)?.runs[2]?.status === "completed",
    );
    const dirtyRun = w.host.product.board.detail(task.id)!.runs[2]!;
    expect(dirtyRun.commitSha).toBeNull();
    await expect(
      use("recordEvidence", { ...activeClaim, ...current, runId: dirtyRun.id }),
    ).rejects.toThrow(/run did not record this clean Git commit/);
  });

  it("rejects a run briefed before an in-flight specification change even when Git did not change", async () => {
    const unblock = Promise.withResolvers<void>();
    const { models, requests } = scriptedModels(async (request) => {
      if (
        !request.tools.includes("finish_task") ||
        request.lastRole === "toolResult"
      )
        return say("Completed.");
      await unblock.promise;
      return call("finish_task", { summary: "Reviewed the brief." });
    });
    const w = await world({ models, captain: false });
    const request = wire(w.client);
    try {
      const repo = await tempDir("eta-requirement-in-flight-");
      git(repo, "init", "-q");
      git(repo, "commit", "-q", "--allow-empty", "-m", "same baseline");
      const commitSha = git(repo, "rev-parse", "HEAD");
      const project = await w.project({ path: repo });
      const developer = await w.agent("Developer");
      const group = await w.group(project.id, [developer.id]);
      const requirement = await request("create", {
        projectId: project.id,
        title: "Approval notification",
        spec: "Notify one project maintainer.",
        items: [{ title: "One maintainer is notified" }],
      });
      const initial = { requirementId: requirement.id, expectedRevision: 1 };
      const acceptanceId = requirement.items[0]!.id;
      const {
        tasks: [task],
      } = (await w.client.call("tasks", "create", {
        conversationId: group.id,
        workspace: "local",
        status: "backlog",
        tasks: [{ title: "Check notification", assignee: developer.id }],
      })) as { tasks: [BoardTaskDetail] };
      await request("linkTask", { ...initial, taskId: task.id });
      await request("linkCriterion", {
        ...initial,
        acceptanceId,
        taskId: task.id,
      });
      await w.client.call("tasks", "update", {
        taskId: task.id,
        status: "todo",
      });
      await until(() =>
        requests.some(
          (request) =>
            request.tools.includes("finish_task") &&
            request.last.includes("Notify one project maintainer."),
        ),
      );
      await request("revise", {
        ...initial,
        title: requirement.title,
        spec: "Notify every project maintainer.",
        changeNote: "Expand the notification scope.",
        items: [{ id: acceptanceId, title: "Every maintainer is notified" }],
      });
      const current = { requirementId: requirement.id, expectedRevision: 2 };
      await request("setCandidate", {
        ...current,
        repositoryId: project.id,
        commitSha,
      });
      await request("setStatus", { ...current, status: "in_review" });

      unblock.resolve();
      const details = () => w.host.product.board.detail(task.id)!;
      await until(() => details().runs[0]?.status === "completed");
      const prior = details().runs[0]!;
      expect(prior.commitSha).toBe(commitSha);
      const evidence = {
        ...current,
        acceptanceId,
        taskId: task.id,
        runId: prior.id,
        repositoryId: project.id,
        commitSha,
        checkId: "notification-scope",
        kind: "test" as const,
        verdict: "passed" as const,
        summary: "Notification assertions passed.",
        source: "synthetic-check",
      };
      await expect(request("recordEvidence", evidence)).rejects.toThrow(
        /did not verify requirement revision 2/,
      );
      await expect(
        request("accept", { ...current, note: "Old report" }),
      ).rejects.toThrow(/passing evidence/);

      await w.client.call("tasks", "rerun", { taskId: task.id });
      await until(() => details().runs[1]?.status === "completed");
      const updated = details().runs[1]!;
      expect(updated.commitSha).toBe(commitSha);
      expect(
        requests.some((request) =>
          request.last.includes("Notify every project maintainer."),
        ),
      ).toBe(true);
      await expect(
        request("recordEvidence", { ...evidence, runId: updated.id }),
      ).resolves.toMatchObject({ revision: 2, runId: updated.id });
      await expect(
        request("accept", { ...current, note: "Current report" }),
      ).resolves.toMatchObject({ revision: 2 });
    } finally {
      unblock.resolve();
      w.client.close();
    }
  });
});
