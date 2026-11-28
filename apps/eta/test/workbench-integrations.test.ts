import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, it } from "vitest";
import { INTEGRATION_EVENT_PATH } from "../src/integrations/path";
import { WorkbenchEventStore } from "../src/workbench-events/store";
import { connect } from "./support/client";
import { tempDir, testHost } from "./support/host";
import { world } from "./support/world";

it("accepts a project-scoped gateway credential only at the ingest route and deduplicates events", async () => {
  const tokenPath = join(await tempDir("workbench-ingest-"), "access-token");
  const host = await testHost({ tokenFile: tokenPath });
  const hostToken = (await readFile(tokenPath, "utf8")).trim();
  const origin = `http://127.0.0.1:${host.port}`;
  const admin = await connect(`ws://127.0.0.1:${host.port}/ws`, {
    authorization: `Bearer ${hostToken}`,
  });
  try {
    await admin.hello();
    const { project } = (await admin.call("projects", "create", {
      path: await tempDir(),
    })) as { project: { id: string } };
    const { source, token } = (await admin.call("integrations", "create", {
      projectId: project.id,
      kind: "wecom",
      title: "Approval group",
      externalProjectKey: "group:approval",
    })) as { source: { id: string }; token: string };
    const body = {
      eventId: "message-12",
      externalProjectKey: "group:approval",
      type: "message.received",
      occurredAt: 123,
      data: { text: "Please preserve the approval history." },
    };
    const send = (
      credential: string,
      payload: Record<string, unknown> = body,
    ) =>
      fetch(new URL(INTEGRATION_EVENT_PATH, origin), {
        method: "POST",
        headers: {
          authorization: `Bearer ${credential}`,
          "content-type": "application/json",
        },
        body: JSON.stringify(payload),
      });
    expect((await send(hostToken)).status).toBe(401);
    expect(
      (await fetch(origin, { headers: { authorization: `Bearer ${token}` } }))
        .status,
    ).toBe(401);
    expect(
      (await send(token, { ...body, externalProjectKey: "group:payroll" }))
        .status,
    ).toBe(403);
    expect(
      (await send(token, { ...body, type: "check.completed" })).status,
    ).toBe(400);

    const first = await send(token);
    expect(first.status).toBe(202);
    expect(await (await send(token)).json()).toEqual(await first.json());
    expect(
      (await send(token, { ...body, data: { text: "Changed" } })).status,
    ).toBe(409);
    expect(
      (await send(token, { ...body, data: { text: "a".repeat(65_000) } }))
        .status,
    ).toBe(413);
    expect(new WorkbenchEventStore(host.db).after(project.id)).toMatchObject([
      {
        projectId: project.id,
        type: body.type,
        payload: body.data,
        occurredAt: 123,
      },
    ]);
    const listing = await admin.call("integrations", "list", {});
    expect(JSON.stringify(listing)).not.toContain(token);
    expect(
      await admin.call("integrations", "revoke", { id: source.id }),
    ).toEqual({ revoked: true });
    expect((await send(token)).status).toBe(401);
  } finally {
    admin.close();
  }
});

it("enqueues one Captain review after opt-in and retains the original source as data", async () => {
  const w = await world({ captain: true, routines: { timer: false } });
  const project = await w.project();
  const { token } = (await w.client.call("integrations", "create", {
    projectId: project.id,
    kind: "wecom",
    title: "Product source",
    externalProjectKey: "group:product",
  })) as { token: string };
  const send = async (eventId: string) =>
    await fetch(`http://127.0.0.1:${w.host.port}${INTEGRATION_EVENT_PATH}`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        eventId,
        externalProjectKey: "group:product",
        type: "document.revised",
        data: { document: "Original source text" },
      }),
    });
  const reviews = () =>
    w.host.db
      .query<{ body: string; data: string }, []>(
        "SELECT body, data FROM captain_review WHERE kind = 'requirement_source_update'",
      )
      .all();
  try {
    expect((await send("before-opt-in")).status).toBe(202);
    expect(reviews()).toEqual([]);
    const saved = await w.client.call("workbenchPolicy", "save", {
      projectId: project.id,
      expectedVersion: 0,
      inboundReview: true,
    });
    expect(saved).toMatchObject({
      version: 1,
      inboundReview: true,
      autoAccept: false,
    });
    await expect(
      w.client.call("workbenchPolicy", "save", {
        projectId: project.id,
        expectedVersion: 0,
        autoAccept: true,
      }),
    ).rejects.toThrow("Project policy changed");
    expect((await send("after-opt-in")).status).toBe(202);
    expect((await send("after-opt-in")).status).toBe(202);
    expect(reviews()).toHaveLength(1);
    expect(JSON.parse(reviews()[0]!.data)).toMatchObject({
      projectId: project.id,
      type: "document.revised",
    });
    expect(reviews()[0]!.body).not.toContain("Original source text");
  } finally {
    w.client.close();
  }
});
