import type { MessageParam } from "@htcode/providers";
import { buildSystemPrompt } from "./system-prompt.js";

export interface UsageTotals {
  input_tokens: number;
  output_tokens: number;
  cache_read_input_tokens: number;
  cache_creation_input_tokens: number;
}

/** Everything that lives across user turns: history, files read, totals. */
export interface ThreadState {
  readonly cwd: string;
  /** Built once, so the cached prefix never changes. */
  readonly system: string;
  readonly messages: MessageParam[];
  readonly readFiles: Set<string>;
  readonly totalUsage: UsageTotals;
  /** null when any turn used a model without a known price. */
  totalCostUsd: number | null;
}

export function createThreadState(cwd: string): ThreadState {
  return {
    cwd,
    system: buildSystemPrompt(cwd),
    messages: [],
    readFiles: new Set(),
    totalUsage: {
      input_tokens: 0,
      output_tokens: 0,
      cache_read_input_tokens: 0,
      cache_creation_input_tokens: 0,
    },
    totalCostUsd: 0,
  };
}
