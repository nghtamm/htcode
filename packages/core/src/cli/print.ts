import { AnthropicHttpError } from "@htcode/providers";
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

export function formatError(e: unknown): string {
  if (e instanceof AnthropicHttpError) {
    return `API error ${e.status} (${e.errorType}): ${e.message}`;
  }
  const message = e instanceof Error ? e.message : String(e);
  return `Error: ${message}`;
}
