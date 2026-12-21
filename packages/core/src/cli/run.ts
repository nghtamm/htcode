import type { ModelProvider } from "@htcode/providers";
import type { AgentEvent, RunAgentOptions, StopReason } from "../agent/loop.js";
import { MAX_TOKENS } from "../agent/defaults.js";
import { defaultTools } from "../tools/registry.js";
import type { CliOptions } from "./args.js";

/** Process exit code for a finished run: 0 only when the model ended its turn. */
export function exitCodeFor(stopReason: StopReason): 0 | 1 {
  return stopReason === "end_turn" ? 0 : 1;
}

/** Maps parsed CLI flags to runAgent options. */
export function agentOptions(
  args: CliOptions,
  cwd: string,
  provider: ModelProvider,
  onEvent: (e: AgentEvent) => void,
): RunAgentOptions {
  return {
    provider,
    tools: defaultTools(),
    cwd,
    prompt: args.prompt,
    model: args.model,
    maxTokens: MAX_TOKENS,
    effort: args.effort,
    maxTurns: args.maxTurns,
    maxCostUsd: args.maxCostUsd,
    onEvent,
  };
}
