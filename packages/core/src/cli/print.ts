import { APIError } from "@htcode/providers";
import type { AgentEvent } from "../agent/loop.js";

const MAX_INPUT_CHARS = 120;

function oneLine(s: string, max: number): string {
  const flat = s.replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max)}...` : flat;
}

export function formatEvent(e: AgentEvent): string {
  switch (e.type) {
    case "assistant_text":
      return e.text;
    case "tool_call":
      return `> ${e.name} ${oneLine(JSON.stringify(e.input) ?? "", MAX_INPUT_CHARS)}`;
    case "tool_result":
      return `${e.isError ? "! error" : "< result"}: ${oneLine(e.content, MAX_INPUT_CHARS)}`;
    case "turn_usage":
      return `[turn ${e.turn}] in=${e.usage.input_tokens} out=${e.usage.output_tokens}`;
  }
}

/** Connection failures are APIErrors without an HTTP status; keep the cause code (e.g. ENOTFOUND). */
export function connectionErrorMessage(e: Error): string {
  const cause = e.cause as { code?: unknown } | undefined;
  const code = typeof cause?.code === "string" ? cause.code : undefined;
  return code && !e.message.includes(code) ? `${e.message} (${code})` : e.message;
}

export function formatError(e: unknown): string {
  if (e instanceof APIError && e.status === undefined) {
    return `Connection error: ${connectionErrorMessage(e)}`;
  }
  if (e instanceof APIError) {
    return `API error ${e.status}: ${e.message}`;
  }
  const message = e instanceof Error ? e.message : String(e);
  return `Error: ${message}`;
}
