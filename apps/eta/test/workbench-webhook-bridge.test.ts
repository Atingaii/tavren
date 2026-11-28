import type { BridgeRoute } from "../src/integrations/bridge";
import { createHmac, randomUUID } from "node:crypto";
import { expect, it } from "vitest";
import { createWebhookBridge } from "../src/integrations/bridge";
import { parseBridgeConfig } from "../src/integrations/bridge-config";
import { WorkbenchEventStore } from "../src/workbench-events/store";
import { world } from "./support/world";

const sign = (secret: string, body: string) =>
  `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;

it("forwards authentic repository and WeCom events across two real HTTP servers", async () => {
  const w = await world({ captain: false });
  const project = await w.project();
  const repository = "Engineering/Approval";
  const wecomKey = "group:product";
  const githubSecret = randomUUID();
  const checkSecret = randomUUID();
  const wecomSecret = randomUUID();
  const create = async (
    kind: "github" | "wecom" | "ci",
    externalProjectKey: string,
  ) =>
    (await w.client.call("integrations", "create", {
      projectId: project.id,
      kind,
      title: `test ${kind}`,
      externalProjectKey,
    })) as { source: { id: string }; token: string };
  const git = await create("github", "approval-source");
  const check = await create("ci", "approval-checks");
  const wecom = await create("wecom", wecomKey);
  const now = 1_798_000_000_000;
  const bridge = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch: createWebhookBridge({
      hostOrigin: `http://127.0.0.1:${w.host.port}`,
      now: () => now,
      routes: [
        {
          name: "git",
          kind: "github",
          repository,
          githubRepositoryId: 42,
          externalProjectKey: "approval-source",
          signingSecret: githubSecret,
          integrationToken: git.token,
        },
        {
          name: "checks",
          kind: "github-ci",
          repository,
          externalProjectKey: "approval-checks",
          signingSecret: checkSecret,
          integrationToken: check.token,
        },
        {
          name: "product",
          kind: "wecom",
          externalProjectKey: wecomKey,
          signingSecret: wecomSecret,
          integrationToken: wecom.token,
        },
      ],
    }),
  });
  try {
    const send = (
      route: string,
      body: string,
      headers: Record<string, string>,
    ) =>
      fetch(new URL(`/webhooks/${route}`, bridge.url), {
        method: "POST",
        headers: { "content-type": "application/json", ...headers },
        body,
      });
    const sendGithub = (
      route: string,
      secret: string,
      event: string,
      body: string,
      signature = sign(secret, body),
    ) =>
      send(route, body, {
        "x-github-event": event,
        "x-github-delivery": randomUUID(),
        "x-hub-signature-256": signature,
      });
    const sendWecom = (
      payload: Record<string, unknown>,
      stamp = now / 1000,
    ) => {
      const body = JSON.stringify(payload);
      return send("product", body, {
        "x-keeltrail-timestamp": String(stamp),
        "x-keeltrail-signature": sign(wecomSecret, `${stamp}.${body}`),
      });
    };

    const commitSha = "a".repeat(40);
    const repo = { id: 42, full_name: "engineering/approval" };
    const push = {
      repository: repo,
      ref: "refs/heads/main",
      before: "b".repeat(40),
      after: commitSha,
    };
    const pushed = JSON.stringify(push, null, 2);
    expect((await sendGithub("git", githubSecret, "push", pushed)).status).toBe(
      202,
    );
    expect((await sendGithub("git", githubSecret, "push", pushed)).status).toBe(
      202,
    );
    expect(
      (
        await sendGithub(
          "git",
          githubSecret,
          "push",
          `${pushed} `,
          sign(githubSecret, pushed),
        )
      ).status,
    ).toBe(401);
    expect(
      (
        await sendGithub(
          "git",
          githubSecret,
          "push",
          JSON.stringify({ ...push, repository: { ...repo, id: 43 } }),
        )
      ).status,
    ).toBe(403);
    expect(
      (
        await sendGithub(
          "git",
          githubSecret,
          "push",
          JSON.stringify({ ...push, ref: "refs/tags/v2" }),
        )
      ).status,
    ).toBe(204);
    expect((await sendGithub("git", githubSecret, "ping", "{}")).status).toBe(
      204,
    );

    const review = JSON.stringify({
      repository: repo,
      action: "synchronize",
      number: 7,
      pull_request: {
        title: "审批规则",
        body: "large external body",
        base: { ref: "main" },
        head: { sha: commitSha },
      },
    });
    expect(
      (await sendGithub("git", githubSecret, "pull_request", review)).status,
    ).toBe(202);
    const finishedCheck = JSON.stringify({
      repository: repo,
      action: "completed",
      evidence: { fake: true },
      check_run: {
        id: 91,
        name: "integration",
        status: "completed",
        conclusion: "success",
        head_sha: commitSha,
      },
    });
    expect(
      (await sendGithub("checks", checkSecret, "check_run", finishedCheck))
        .status,
    ).toBe(202);

    const document = {
      externalProjectKey: wecomKey,
      eventId: "document-11-v2",
      type: "document.revised",
      occurredAt: now,
      data: { text: "活动开始后不得撤回。", url: "https://example.invalid/11" },
    };
    expect((await sendWecom(document, now / 1000 - 301)).status).toBe(401);
    expect(
      (await sendWecom({ ...document, externalProjectKey: "group:finance" }))
        .status,
    ).toBe(403);
    expect(
      (await sendWecom({ ...document, type: "check.completed" })).status,
    ).toBe(400);
    expect((await sendWecom(document)).status).toBe(202);
    expect(
      (await sendWecom({ ...document, data: { text: "other version" } }))
        .status,
    ).toBe(409);
    expect(
      new WorkbenchEventStore(w.host.db)
        .after(project.id)
        .map(({ type, payload }) => ({ type, payload })),
    ).toEqual([
      {
        type: "commit.updated",
        payload: {
          repository,
          githubRepositoryId: 42,
          ref: push.ref,
          before: push.before,
          commitSha,
          forced: false,
        },
      },
      {
        type: "pull_request.updated",
        payload: {
          repository,
          githubRepositoryId: 42,
          action: "synchronize",
          number: 7,
          title: "审批规则",
          baseRef: "main",
          commitSha,
          merged: false,
        },
      },
      {
        type: "check.completed",
        payload: {
          repository,
          githubRepositoryId: 42,
          checkId: 91,
          checkName: "integration",
          conclusion: "success",
          commitSha,
          providerEvent: "check_run",
        },
      },
      { type: "document.revised", payload: document.data },
    ]);
    await w.client.call("integrations", "revoke", { id: wecom.source.id });
    expect(
      (await sendWecom({ ...document, eventId: "document-11-v3" })).status,
    ).toBe(502);
  } finally {
    await bridge.stop(true);
    w.client.close();
  }
});

it("pins CI proof forwarding to the configured repository and named checks", async () => {
  const calls: unknown[] = [];
  const token = `${randomUUID()}.${"a".repeat(43)}`;
  const downstream = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(request) {
      calls.push({
        path: new URL(request.url).pathname,
        auth: request.headers.get("authorization"),
        body: await request.json(),
      });
      return new Response(null, { status: 202 });
    },
  });
  const signingSecret = randomUUID();
  const route: BridgeRoute = {
    kind: "ci",
    name: "proof",
    externalProjectKey: "approval-proofs",
    repositoryId: "repo-approval",
    checkIds: ["integration"],
    signingSecret,
    integrationToken: token,
  };
  const handle = createWebhookBridge({
    hostOrigin: downstream.url.origin,
    routes: [route],
  });
  const timestamp = Math.floor(Date.now() / 1000);
  const proof = {
    requirementId: "requirement-1",
    expectedRevision: 2,
    acceptanceId: "criterion-1",
    taskId: "task-1",
    runId: "run-1",
    runKind: "runner_delivery",
    repositoryId: "repo-approval",
    commitSha: "a".repeat(40),
    checkId: "integration",
    verdict: "passed",
    summary: "Checked the same SHA",
  };
  const send = (data: Record<string, unknown>, signature = true) => {
    const envelope = {
      eventId: "ci-1",
      externalProjectKey: route.externalProjectKey,
      type: "check.completed",
      data,
    };
    const body = JSON.stringify(envelope);
    return handle(
      new Request("http://127.0.0.1/webhooks/proof", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-keeltrail-timestamp": String(timestamp),
          ...(signature
            ? {
                "x-keeltrail-signature": sign(
                  signingSecret,
                  `${timestamp}.${body}`,
                ),
              }
            : {}),
        },
        body,
      }),
    );
  };
  try {
    expect((await send({ evidence: proof }, false)).status).toBe(401);
    expect(
      (await send({ evidence: { ...proof, expectedRevision: 0 } })).status,
    ).toBe(400);
    expect(
      (await send({ evidence: { ...proof, checkId: "other" } })).status,
    ).toBe(403);
    expect(
      (await send({ evidence: { ...proof, repositoryId: "other" } })).status,
    ).toBe(403);
    expect(calls).toEqual([]);
    expect((await send({ evidence: proof })).status).toBe(202);
    expect(calls).toEqual([
      {
        path: "/api/workbench/events",
        auth: `Bearer ${token}`,
        body: {
          eventId: "ci-1",
          externalProjectKey: route.externalProjectKey,
          type: "check.completed",
          data: { evidence: proof },
        },
      },
    ]);
  } finally {
    await downstream.stop(true);
  }
});

it("resolves credentials from environment names and rejects inline secrets or remote HTTP", () => {
  const config = {
    hostOrigin: "http://127.0.0.1:8787",
    routes: [
      {
        kind: "wecom",
        name: "product",
        externalProjectKey: "group:product",
        signingSecretEnv: "PRODUCT_SECRET",
        integrationTokenEnv: "PRODUCT_TOKEN",
      },
    ],
  };
  const env = {
    PRODUCT_SECRET: randomUUID(),
    PRODUCT_TOKEN: `${randomUUID()}.${"a".repeat(43)}`,
  };
  expect(parseBridgeConfig(config, env)).toMatchObject({
    port: 8791,
    routes: [
      {
        signingSecret: env.PRODUCT_SECRET,
        integrationToken: env.PRODUCT_TOKEN,
      },
    ],
  });
  expect(() => parseBridgeConfig(config, {})).toThrow(
    /missing its signing secret/,
  );
  expect(() =>
    parseBridgeConfig({ ...config, auth: "raw-secret" }, env),
  ).toThrow(/invalid webhook bridge configuration/);
  expect(() =>
    createWebhookBridge(
      parseBridgeConfig(
        { ...config, hostOrigin: "http://remote.example" },
        env,
      ),
    ),
  ).toThrow(/HTTPS or loopback HTTP/);
});
