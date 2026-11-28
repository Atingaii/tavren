import type { BridgeOptions, BridgeRoute } from "./bridge";
import { Type } from "typebox";
import { Value } from "typebox/value";

const variable = Type.String({ pattern: "^[A-Z_][A-Z0-9_]*$" });
const scope = {
  name: Type.String(),
  externalProjectKey: Type.String(),
  signingSecretEnv: variable,
  integrationTokenEnv: variable,
};
const strict = { additionalProperties: false };
const configSchema = Type.Object(
  {
    hostOrigin: Type.String(),
    port: Type.Optional(Type.Integer({ minimum: 1, maximum: 65535 })),
    routes: Type.Array(
      Type.Union([
        Type.Object(
          {
            ...scope,
            kind: Type.Union([
              Type.Literal("github"),
              Type.Literal("github-ci"),
            ]),
            repository: Type.String(),
            githubRepositoryId: Type.Optional(
              Type.Integer({ minimum: 1, maximum: Number.MAX_SAFE_INTEGER }),
            ),
          },
          strict,
        ),
        Type.Object({ ...scope, kind: Type.Literal("wecom") }, strict),
        Type.Object(
          {
            ...scope,
            kind: Type.Literal("ci"),
            repositoryId: Type.String(),
            checkIds: Type.Array(Type.String(), {
              minItems: 1,
              uniqueItems: true,
            }),
          },
          strict,
        ),
      ]),
      { minItems: 1 },
    ),
  },
  strict,
);

export function parseBridgeConfig(
  input: unknown,
  env: Readonly<Record<string, string | undefined>>,
): BridgeOptions & { port: number } {
  if (!Value.Check(configSchema, input))
    throw new Error("invalid webhook bridge configuration");
  const routes = input.routes.map((route): BridgeRoute => {
    const { signingSecretEnv, integrationTokenEnv, ...settings } = route;
    const signingSecret = env[signingSecretEnv];
    const integrationToken = env[integrationTokenEnv];
    if (!signingSecret || !integrationToken)
      throw new Error(
        `webhook route ${route.name} is missing its signing secret or scoped Host token`,
      );
    return { ...settings, signingSecret, integrationToken };
  });
  return { hostOrigin: input.hostOrigin, port: input.port ?? 8791, routes };
}
