import {
  costUsd,
  hasPricing,
  pricedModels,
  type MessageParam,
  type MessagesResponse,
  type ModelProvider,
  type ToolResultBlock,
  type ToolUseBlock,
  type Usage,
} from "@htcode/providers";
import { createToolRegistry } from "../tools/registry.js";
import type { Tool, ToolContext, ToolOutcome } from "../tools/types.js";
import { buildSystemPrompt } from "./system-prompt.js";
import { closeDanglingToolUses } from "./tool-pairing.js";

export type AgentEvent =
  /** A piece of text as it streams in; `index` is the content block index. */
  | { type: "text_delta"; index: number; text: string }
  /** A complete text block, after its deltas. */
  | { type: "assistant_text"; index: number; text: string }
  | { type: "tool_call"; id: string; name: string; input: unknown }
  | { type: "tool_result"; id: string; name: string; content: string; isError: boolean }
  | {
      type: "turn_usage";
      turn: number;
      /** The model that answered, from the response. */
      model: string;
      /** The model id that was sent in the request. */
      requestedModel: string;
      usage: Usage;
      costUsd: number | null;
      totalCostUsd: number | null;
      /** True when the stream ended early: usage counts only the input side, so cost is a lower bound. */
      incomplete: boolean;
    };

export type StopReason = "end_turn" | "max_turns" | "max_tokens" | "max_cost" | "refusal" | "other";

export interface AgentResult {
  stopReason: StopReason;
  rawStopReason: string;
  messages: MessageParam[];
  finalText: string;
  totalUsage: {
    input_tokens: number;
    output_tokens: number;
    cache_read_input_tokens: number;
    cache_creation_input_tokens: number;
  };
  /** null when any turn used a model without a known price. */
  totalCostUsd: number | null;
  turns: number;
}

export interface RunAgentOptions {
  provider: ModelProvider;
  tools: Tool[];
  cwd: string;
  prompt: string;
  model: string;
  maxTokens: number;
  effort: "low" | "medium" | "high" | "xhigh" | "max";
  maxTurns: number;
  /** Stop before the next request once total cost reaches this. Needs a priced model. */
  maxCostUsd?: number;
  onEvent?: (e: AgentEvent) => void;
}

function isToolUse(block: MessagesResponse["content"][number]): block is ToolUseBlock {
  return block.type === "tool_use";
}

function textOf(content: MessagesResponse["content"]): string {
  return content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("");
}

export async function runAgent(opts: RunAgentOptions): Promise<AgentResult> {
  if (opts.maxCostUsd !== undefined && !hasPricing(opts.model)) {
    throw new Error(
      `--max-cost needs a priced model, but "${opts.model}" has no pricing. Priced models: ${pricedModels().join(", ")}`,
    );
  }
  const registry = createToolRegistry(opts.tools);
  const ctx: ToolContext = { cwd: opts.cwd, readFiles: new Set() };
  // A throwing listener must not stop the run and leave a tool_use without its result.
  const safeEmit = (e: AgentEvent): void => {
    try {
      opts.onEvent?.(e);
    } catch {
      // listener errors are ignored
    }
  };
  const system = buildSystemPrompt(opts.cwd);
  const messages: MessageParam[] = [{ role: "user", content: opts.prompt }];
  const totalUsage = {
    input_tokens: 0,
    output_tokens: 0,
    cache_read_input_tokens: 0,
    cache_creation_input_tokens: 0,
  };
  let totalCostUsd: number | null = 0;
  let finalText = "";
  let turns = 0;

  const finish = (stopReason: StopReason, rawStopReason: string): AgentResult => ({
    stopReason,
    rawStopReason,
    messages,
    finalText,
    totalUsage,
    totalCostUsd,
    turns,
  });

  const recordUsage = (model: string, usage: Usage, incomplete: boolean): void => {
    totalUsage.input_tokens += usage.input_tokens;
    totalUsage.output_tokens += usage.output_tokens;
    totalUsage.cache_read_input_tokens += usage.cache_read_input_tokens ?? 0;
    totalUsage.cache_creation_input_tokens += usage.cache_creation_input_tokens ?? 0;
    const turnCost = costUsd(opts.model, usage);
    totalCostUsd = totalCostUsd === null || turnCost === null ? null : totalCostUsd + turnCost;
    safeEmit({
      type: "turn_usage",
      turn: turns,
      model,
      requestedModel: opts.model,
      usage,
      costUsd: turnCost,
      totalCostUsd,
      incomplete,
    });
  };

  let raw = "";
  while (turns < opts.maxTurns) {
    turns++;
    let started: { model: string; usage: Usage } | undefined;
    let response: MessagesResponse | undefined;
    try {
      for await (const ev of opts.provider.stream({
        model: opts.model,
        max_tokens: opts.maxTokens,
        system,
        messages,
        tools: registry.definitions,
        output_config: { effort: opts.effort },
        // Automatic prompt caching: the API marks the last cacheable block.
        cache_control: { type: "ephemeral" },
      })) {
        if (ev.type === "message_start") started = { model: ev.model, usage: ev.usage };
        else if (ev.type === "text_delta")
          safeEmit({ type: "text_delta", index: ev.index, text: ev.text });
        else response = ev.message;
      }
      if (!response) throw new Error("model stream ended without a message");
    } catch (err) {
      // A broken stream is not retried and its partial message is never appended: only the
      // input tokens already announced by message_start are billed, so count them and rethrow.
      if (started) recordUsage(started.model, started.usage, true);
      throw err;
    }
    raw = response.stop_reason ?? "unknown";
    recordUsage(response.model, response.usage, false);

    // Appended exactly as received: thinking blocks (with signature) and unknown types included.
    messages.push({ role: "assistant", content: response.content });
    finalText = textOf(response.content);
    response.content.forEach((block, index) => {
      if (block.type === "text") safeEmit({ type: "assistant_text", index, text: block.text });
    });

    if (raw === "end_turn" || raw === "stop_sequence") return finish("end_turn", raw);
    // Early stops: any tool_use in this response will never run, so answer it.
    const stopped = (reason: StopReason): AgentResult => {
      closeDanglingToolUses(messages, `response stopped (${raw})`);
      return finish(reason, raw);
    };
    if (raw === "max_tokens") return stopped("max_tokens");
    if (raw === "refusal") return stopped("refusal");
    if (raw !== "tool_use") return stopped("other");

    const uses = response.content.filter(isToolUse);
    if (uses.length === 0) return finish("other", raw);

    // The loop would continue here; stop first if the cost cap is reached.
    if (opts.maxCostUsd !== undefined && totalCostUsd !== null && totalCostUsd >= opts.maxCostUsd) {
      closeDanglingToolUses(messages, "cost limit reached");
      return finish("max_cost", raw);
    }

    // Consecutive read-only tools overlap; a write tool runs alone. Results keep tool_use order.
    const results: ToolResultBlock[] = [];
    for (const batch of batchToolUses(uses, registry.get)) {
      const blocks = await Promise.all(
        batch.map(async (use) => {
          safeEmit({ type: "tool_call", id: use.id, name: use.name, input: use.input });
          const outcome = await runTool(registry.get(use.name), use.name, use.input, ctx);
          safeEmit({
            type: "tool_result",
            id: use.id,
            name: use.name,
            content: outcome.content,
            isError: outcome.isError,
          });
          const block: ToolResultBlock = {
            type: "tool_result",
            tool_use_id: use.id,
            content: outcome.content,
          };
          if (outcome.isError) block.is_error = true;
          return block;
        }),
      );
      results.push(...blocks);
    }
    messages.push({ role: "user", content: results });
  }

  // Cap reached right after a turn whose tool_results were already appended.
  return finish("max_turns", raw);
}

/** Cuts tool_use blocks into batches: runs of read-only tools, or one write tool alone. */
function batchToolUses(
  uses: ToolUseBlock[],
  get: (name: string) => Tool | undefined,
): ToolUseBlock[][] {
  const batches: ToolUseBlock[][] = [];
  let prevReadOnly = false;
  for (const use of uses) {
    // Unknown tools only return an error, so they count as read-only.
    const readOnly = get(use.name)?.readOnly ?? true;
    if (readOnly && prevReadOnly) batches[batches.length - 1]!.push(use);
    else batches.push([use]);
    prevReadOnly = readOnly;
  }
  return batches;
}

async function runTool(
  tool: Tool | undefined,
  name: string,
  input: unknown,
  ctx: ToolContext,
): Promise<ToolOutcome> {
  if (!tool) return { content: `Unknown tool: ${name}`, isError: true };
  try {
    return await tool.execute(input, ctx);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return { content: `Tool ${name} failed: ${msg}`, isError: true };
  }
}
