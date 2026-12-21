import { APIConnectionError, APIError, APIUserAbortError } from "@htcode/providers";

/** Connection failures have no HTTP status; keep the cause code (e.g. ENOTFOUND). */
export function connectionErrorMessage(e: Error): string {
  const cause = e.cause as { code?: unknown } | undefined;
  const code = typeof cause?.code === "string" ? cause.code : undefined;
  if (code === undefined || e.message.includes(code)) return e.message;
  return `${e.message} (${code})`;
}

export interface ErrorInfo {
  kind: "connection" | "aborted" | "api" | "other";
  /** HTTP status, 0 when the request got no response. Absent for non-API errors and for errors that arrive inside a stream. */
  status?: number;
  errorType?: string;
  message: string;
}

/** Sorts an error thrown by the provider into one shape shared by the CLI output and the debug log. */
export function describeError(e: unknown): ErrorInfo {
  if (e instanceof APIConnectionError) {
    return {
      kind: "connection",
      status: 0,
      errorType: "network_error",
      message: connectionErrorMessage(e),
    };
  }
  if (e instanceof APIUserAbortError) {
    return { kind: "aborted", status: 0, errorType: "aborted", message: "Request aborted." };
  }
  if (e instanceof APIError) {
    // The body is {type: "error", error: {type, message}}; the SDK message repeats the status.
    const body = e.error as { error?: { type?: unknown; message?: unknown } } | undefined;
    const type = body?.error?.type;
    const message = body?.error?.message;
    return {
      kind: "api",
      status: e.status,
      errorType: typeof type === "string" ? type : undefined,
      message: typeof message === "string" ? message : e.message,
    };
  }
  return { kind: "other", message: e instanceof Error ? e.message : String(e) };
}
