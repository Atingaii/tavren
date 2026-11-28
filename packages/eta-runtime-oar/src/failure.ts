import type { FailureClass } from "@botiverse/oar";
import type { RunFailure } from "@eta/core";
import { failureAdvice } from "@botiverse/oar/observe";

const codes: Record<FailureClass, RunFailure["code"]> = {
  auth: "auth",
  quota: "quota",
  billing: "quota",
  rate_limited: "rate_limit",
  model_unavailable: "model_not_found",
  input_too_large: "context_overflow",
  model_refused: "invalid_request",
  invalid_request: "invalid_request",
  overloaded: "server_error",
  provider: "server_error",
  runtime_exited: "unknown",
  limit_reached: "invalid_request",
  output_schema: "invalid_request",
  unknown: "unknown",
};

const transportError =
  /\b(?:econnreset|econnrefused|eai_again|enotfound|etimedout|network|connection (?:reset|lost|refused)|socket hang up|timed? out)\b/iu;

/** Adapt the native classifier to the kernel's existing failure and retry contract. */
export function nativeRunFailure(
  source: {
    failure: FailureClass;
    reason: string;
    status?: number | undefined;
  },
  provider?: string,
  modelId?: string,
): RunFailure {
  const { failure, reason, status } = source;
  const network =
    (failure === "provider" || failure === "unknown") &&
    transportError.test(reason);
  return {
    code: network ? "network" : codes[failure],
    provider,
    modelId,
    httpStatus: status,
    providerMessage: reason,
    attempt: 1,
    retryable: network || failureAdvice(failure).retry === "now",
  };
}

/** Native handshakes and older task runs can supply only the adapter's error text. */
export function legacyNativeRunFailure(
  error: string | undefined,
  provider?: string,
  modelId?: string,
): RunFailure | undefined {
  if (error === undefined) return undefined;
  // These two requests attach to an existing session before any task input is sent.
  if (
    /^ACP request session\/(?:resume|load) timed out after \d+ms$/u.test(error)
  )
    return nativeRunFailure(
      { failure: "unknown", reason: error },
      provider,
      modelId,
    );
  const separator = error.indexOf(":");
  if (separator <= 0) return undefined;
  const kind = error.slice(0, separator);
  if (!Object.hasOwn(codes, kind)) return undefined;
  return nativeRunFailure(
    {
      failure: kind as FailureClass,
      reason: error.slice(separator + 1).trim(),
    },
    provider,
    modelId,
  );
}
