import { APIError } from "@htcode/providers";
import type { AgentEvent, AgentResult } from "../agent/loop.js";
import { findUnpairedToolUses } from "../agent/tool-pairing.js";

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
      return `[turn ${e.turn} ${e.model}] in=${e.usage.input_tokens} cache_read=${e.usage.cache_read_input_tokens ?? 0} cache_write=${e.usage.cache_creation_input_tokens ?? 0} out=${e.usage.output_tokens} ${formatCost(e.costUsd)} (total ${formatCost(e.totalCostUsd)})`;
  }
}

function formatCost(c: number | null): string {
  return c === null ? "$?" : `$${c.toFixed(6)}`;
}

/** Per-turn token counts, kept by the CLI from turn_usage events. */
export type TurnTokens = AgentResult["totalUsage"];

export function formatSummary(result: AgentResult, perTurn: TurnTokens[] = []): string {
  const u = result.totalUsage;
  const later = perTurn.slice(1);
  const read = later.reduce((n, t) => n + t.cache_read_input_tokens, 0);
  const total = later.reduce(
    (n, t) => n + t.input_tokens + t.cache_read_input_tokens + t.cache_creation_input_tokens,
    0,
  );
  const hit = later.length === 0 || total === 0 ? "-" : `${Math.round((read / total) * 100)}%`;
  return [
    `stop: ${result.stopReason} | turns: ${result.turns} | cost: ${formatCost(result.totalCostUsd)}`,
    `tokens: in=${u.input_tokens} cache_read=${u.cache_read_input_tokens} cache_write=${u.cache_creation_input_tokens} out=${u.output_tokens} | cache hit from turn 2: ${hit}`,
    `unpaired tool_use: ${findUnpairedToolUses(result.messages).length}`,
  ].join("\n");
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
