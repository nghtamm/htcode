import type { MessagesRequest, MessagesResponse } from "./types.js";

export class AnthropicHttpError extends Error {
  status: number;
  errorType: string;
  constructor(status: number, errorType: string, message: string) {
    super(message);
    this.name = "AnthropicHttpError";
    this.status = status;
    this.errorType = errorType;
  }
}

export interface CreateMessageOptions {
  apiKey: string;
  fetch?: typeof fetch;
  baseUrl?: string;
}

const ANTHROPIC_VERSION = "2026-10-21";

/** Gửi đúng một request tới Messages API, không retry (M1). */
export async function createMessage(
  req: MessagesRequest,
  opts: CreateMessageOptions,
): Promise<MessagesResponse> {
  const doFetch = opts.fetch ?? globalThis.fetch;
  const baseUrl = opts.baseUrl ?? "https://api.anthropic.com";

  let res: Response;
  try {
    res = await doFetch(`${baseUrl}/v1/messages`, {
      method: "POST",
      headers: {
        "x-api-key": opts.apiKey,
        "anthropic-version": ANTHROPIC_VERSION,
        "content-type": "application/json",
      },
      body: JSON.stringify(req),
    });
  } catch (e) {
    let message = e instanceof Error ? e.message : String(e);
    const code = e instanceof Error ? (e.cause as { code?: unknown } | undefined)?.code : undefined;
    if (typeof code === "string") message += ` (${code})`;
    throw new AnthropicHttpError(0, "network_error", message);
  }

  const text = await res.text();
  if (!res.ok) {
    let errorType = "unknown";
    let message = text || `HTTP ${res.status}`;
    try {
      const parsed = JSON.parse(text) as { error?: { type?: string; message?: string } };
      if (parsed.error?.type) errorType = parsed.error.type;
      if (parsed.error?.message) message = parsed.error.message;
    } catch {
      // body không phải JSON: giữ errorType "unknown"
    }
    throw new AnthropicHttpError(res.status, errorType, message);
  }
  return JSON.parse(text) as MessagesResponse;
}
