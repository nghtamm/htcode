import type { Usage } from "@htcode/providers";
import type { AgentEvent, AgentResult } from "../agent/loop.js";
import { findUnpairedToolUses } from "../agent/tool-pairing.js";
import { describeError } from "../errors.js";

const MAX_INPUT_CHARS = 120;
const SHORT_ID_CHARS = 6;

function oneLine(s: string, max: number): string {
  const flat = s.replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max)}...` : flat;
}

export function formatEvent(e: AgentEvent): string {
  switch (e.type) {
    case "text_delta":
      return e.text;
    case "assistant_text":
      // The text was already written delta by delta; the empty line ends it.
      return "";
    case "tool_call":
      return `> ${toolLabel(e)} ${oneLine(JSON.stringify(e.input) ?? "", MAX_INPUT_CHARS)}`;
    case "tool_result":
      return `${e.isError ? "! error" : "< result"} ${toolLabel(e)}: ${oneLine(e.content, MAX_INPUT_CHARS)}`;
    case "turn_usage": {
      const model = e.model === e.requestedModel ? e.model : `${e.requestedModel}->${e.model}`;
      return `[turn ${e.turn} ${model}] in=${e.usage.input_tokens} cache_read=${e.usage.cache_read_input_tokens ?? 0} cache_write=${e.usage.cache_creation_input_tokens ?? 0} out=${e.usage.output_tokens} ${formatCost(e.costUsd)} (total ${formatCost(e.totalCostUsd)})${e.incomplete ? " [incomplete: stream failed, cost is a lower bound]" : ""}`;
    }
  }
}

/**
 * Returns the listener that prints events to `out`. Text deltas are written without a newline,
 * so any other event first ends the partial line (a stream can fail mid-text).
 */
export function createEventPrinter(out: { write(s: string): unknown }): (e: AgentEvent) => void {
  let partialLine = false;
  return (e) => {
    if (e.type === "text_delta") {
      out.write(formatEvent(e));
      partialLine = true;
      return;
    }
    if (partialLine && e.type !== "assistant_text") out.write("\n");
    partialLine = false;
    out.write(`${formatEvent(e)}\n`);
  };
}

/** "grep#917835": tool name and the id tail, so parallel results can be matched to their call. */
function toolLabel(e: { name: string; id: string }): string {
  return `${e.name}#${e.id.slice(-SHORT_ID_CHARS)}`;
}

function formatCost(c: number | null): string {
  return c === null ? "$?" : `$${c.toFixed(6)}`;
}

/** Per-turn token counts, kept by the CLI from turn_usage events. */
export type TurnTokens = AgentResult["totalUsage"];

/** The one place that turns a response's usage into TurnTokens (null cache fields count as 0). */
export function turnTokens(usage: Usage): TurnTokens {
  return {
    input_tokens: usage.input_tokens,
    output_tokens: usage.output_tokens,
    cache_read_input_tokens: usage.cache_read_input_tokens ?? 0,
    cache_creation_input_tokens: usage.cache_creation_input_tokens ?? 0,
  };
}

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

export function formatError(e: unknown): string {
  const info = describeError(e);
  switch (info.kind) {
    case "connection":
      return `Connection error: ${info.message}`;
    case "aborted":
      return info.message;
    case "api": {
      // No status for an error event inside a stream: the HTTP response itself was 200.
      const status = info.status === undefined ? "" : ` ${info.status}`;
      const type = info.errorType ? ` ${info.errorType}` : "";
      return `API error${status}${type}: ${info.message}`;
    }
    case "other":
      return `Error: ${info.message}`;
  }
}
