import type { IntegrationInbox } from "./inbound";
import { Args, productPlugin } from "../wire";

export function integrationsPlugin(
  inbox: IntegrationInbox,
  applied: () => void,
) {
  return productPlugin(
    "integrations",
    ({ wire }) => {
      const deactivate = [
        wire.handle("integrations", "list", () => ({
          result: { sources: inbox.list() },
        })),
        wire.handle("integrations", "create", (call) => {
          const args = new Args(call);
          return {
            result: inbox.create({
              projectId: args.string("projectId"),
              kind: args.string("kind"),
              title: args.string("title"),
              externalProjectKey: args.string("externalProjectKey"),
            }),
          };
        }),
        wire.handle("integrations", "revoke", (call) => ({
          result: { revoked: inbox.revoke(new Args(call).string("id")) },
        })),
      ];
      return () => {
        for (const off of deactivate) off();
      };
    },
    applied,
  );
}
