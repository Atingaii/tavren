import type { IntegrationInbox } from "./inbound";
import { IngestError } from "./inbound";
import { INTEGRATION_EVENT_PATH } from "./path";

const maxBytes = 64_000;

async function parseEvent(request: Request): Promise<unknown> {
  if (
    !/^application\/json(?:\s*;.*)?$/i.test(
      request.headers.get("content-type") ?? "",
    )
  )
    throw new IngestError(415, "expected application/json");
  if (Number(request.headers.get("content-length")) > maxBytes)
    throw new IngestError(413, "event body is too large");
  const reader = request.body?.getReader();
  if (reader === undefined)
    throw new IngestError(400, "event body is required");
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let bytes = 0;
  let text = "";
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      bytes += chunk.value.byteLength;
      if (bytes > maxBytes) {
        await reader.cancel();
        throw new IngestError(413, "event body is too large");
      }
      text += decoder.decode(chunk.value, { stream: true });
    }
    return JSON.parse(text + decoder.decode());
  } catch (error) {
    if (error instanceof IngestError) throw error;
    throw new IngestError(400, "event body must be valid UTF-8 JSON");
  } finally {
    reader.releaseLock();
  }
}

export function integrationRoutes(inbox: IntegrationInbox) {
  return async (request: Request): Promise<Response | undefined> => {
    if (new URL(request.url).pathname !== INTEGRATION_EVENT_PATH)
      return undefined;
    if (request.method !== "POST")
      return new Response(null, { status: 405, headers: { Allow: "POST" } });
    try {
      const authorization = request.headers.get("authorization");
      if (authorization === null)
        throw new IngestError(401, "invalid integration credential");
      const raw = await parseEvent(request);
      const event = inbox.ingest(authorization, raw);
      return Response.json({ event }, { status: 202 });
    } catch (error) {
      if (!(error instanceof IngestError)) throw error;
      return Response.json({ error: error.message }, { status: error.status });
    }
  };
}
