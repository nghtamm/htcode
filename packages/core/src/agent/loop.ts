import type { Effort } from "@htcode/protocol";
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
import { createThreadState, type ThreadState, type UsageTotals } from "./thread-state.js";
import { closeDanglingToolUses } from "./tool-pairing.js";

export type AgentEvent =
  /** A piece of text as it streams in; `index` is the content block index. */
  | { type: "text_delta"; index: number; text: string }
  /** A complete text block, after its deltas. */
  | { type: "assistant_text"; index: number; text: string }
  | { type: "tool_call"; id: string; name: string; input: unknown }
  | {
      type: "tool_result";
      id: string;
      name: string;
      content: string;
      isError: boolean;
      status: ToolCallStatus;
    }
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

/** How a tool call ended. "declined" means the user (or a failing approval callback) said no. */
export type ToolCallStatus = "completed" | "failed" | "declined" | "interrupted";

export type StopReason =
  "end_turn" | "max_turns" | "max_tokens" | "max_cost" | "refusal" | "interrupted" | "other";

export interface AgentResult {
  stopReason: StopReason;
  rawStopReason: string;
  /** The live thread history, not a copy: later runs on the same thread append to it. */
  messages: MessageParam[];
  finalText: string;
  totalUsage: UsageTotals;
  /** null when any turn used a model without a known price. */
  totalCostUsd: number | null;
  turns: number;
}

export interface ApprovalCall {
  id: string;
  name: string;
  input: unknown;
}

export type ApprovalDecision = { decision: "accept" } | { decision: "decline"; reason?: string };

/** Asks the user. Anything but a resolved `{ decision: "accept" }` means the tool does not run. */
export type RequestApprovalFn = (
  call: ApprovalCall,
  signal?: AbortSignal,
) => Promise<ApprovalDecision>;

export interface RunAgentOptions {
  provider: ModelProvider;
  tools: Tool[];
  /** Used to start a new thread when `thread` is not given; ignored otherwise. */
  cwd: string;
  /** History and totals that outlive this run. Without it the run gets a fresh thread. */
  thread?: ThreadState;
  prompt: string;
  model: string;
  maxTokens: number;
  effort: Effort;
  maxTurns: number;
  /** Stop before the next request once total cost reaches this. Needs a priced model. */
  maxCostUsd?: number;
  /** Aborts the run: the model request is cancelled, bash is killed, waiting tools are not started. */
  signal?: AbortSignal;
  /** Asked before each known tool with `readOnly: false` runs. Without it nothing is asked. */
  requestApproval?: RequestApprovalFn;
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
  const thread = opts.thread ?? createThreadState(opts.cwd);
  const ctx: ToolContext = { cwd: thread.cwd, readFiles: thread.readFiles, signal: opts.signal };
  // A throwing listener must not stop the run and leave a tool_use without its result.
  const safeEmit = (e: AgentEvent): void => {
    try {
      opts.onEvent?.(e);
    } catch {
      // listener errors are ignored
    }
  };
  const { messages, totalUsage } = thread;
  let finalText = "";
  let turns = 0;

  const finish = (stopReason: StopReason, rawStopReason: string): AgentResult => ({
    stopReason,
    rawStopReason,
    messages,
    finalText,
    totalUsage: { ...totalUsage },
    totalCostUsd: thread.totalCostUsd,
    turns,
  });

  const recordUsage = (model: string, usage: Usage, incomplete: boolean): void => {
    totalUsage.input_tokens += usage.input_tokens;
    totalUsage.output_tokens += usage.output_tokens;
    totalUsage.cache_read_input_tokens += usage.cache_read_input_tokens ?? 0;
    totalUsage.cache_creation_input_tokens += usage.cache_creation_input_tokens ?? 0;
    const turnCost = costUsd(opts.model, usage);
    thread.totalCostUsd =
      thread.totalCostUsd === null || turnCost === null ? null : thread.totalCostUsd + turnCost;
    safeEmit({
      type: "turn_usage",
      turn: turns,
      model,
      requestedModel: opts.model,
      usage,
      costUsd: turnCost,
      totalCostUsd: thread.totalCostUsd,
      incomplete,
    });
  };

  // The user's stop wins over the cost cap.
  if (opts.signal?.aborted) return finish("interrupted", "interrupted");
  // The cap covers the whole thread, so an earlier turn may already have used it up.
  if (
    opts.maxCostUsd !== undefined &&
    thread.totalCostUsd !== null &&
    thread.totalCostUsd >= opts.maxCostUsd
  ) {
    return finish("max_cost", "max_cost");
  }
  messages.push({ role: "user", content: opts.prompt });
  // The prompt is in the history now. Tell the model the turn was cut short, as the last step,
  // so the next turn does not resume the stopped work.
  const finishInterrupted = (): AgentResult => {
    messages.push({ role: "user", content: INTERRUPT_MARKER });
    return finish("interrupted", "interrupted");
  };

  let raw = "";
  while (turns < opts.maxTurns) {
    turns++;
    let started: { model: string; usage: Usage } | undefined;
    let response: MessagesResponse | undefined;
    try {
      for await (const ev of opts.provider.stream(
        {
          model: opts.model,
          max_tokens: opts.maxTokens,
          system: thread.system,
          messages,
          tools: registry.definitions,
          output_config: { effort: opts.effort },
          // Automatic prompt caching: the API marks the last cacheable block.
          cache_control: { type: "ephemeral" },
        },
        { signal: opts.signal },
      )) {
        if (ev.type === "message_start") started = { model: ev.model, usage: ev.usage };
        else if (ev.type === "text_delta")
          safeEmit({ type: "text_delta", index: ev.index, text: ev.text });
        else response = ev.message;
      }
      if (!response) throw new Error("model stream ended without a message");
    } catch (err) {
      // A broken stream is not retried and its partial message is never appended. The input
      // tokens announced by message_start are the only ones we know of, so count them. Generated
      // output is billed too, so the cost shown is a lower bound.
      if (started) recordUsage(started.model, started.usage, true);
      // An abort is the user's stop, not a failure: ask the signal, not the error class.
      if (opts.signal?.aborted) return finishInterrupted();
      throw err;
    }
    raw = response.stop_reason ?? "unknown";
    recordUsage(response.model, response.usage, false);

    // Appended exactly as received: thinking blocks (with signature) and unknown types included.
    // An empty assistant message is invalid for the API, so it is skipped.
    if (response.content.length > 0)
      messages.push({ role: "assistant", content: response.content });
    finalText = textOf(response.content);
    response.content.forEach((block, index) => {
      if (block.type === "text") safeEmit({ type: "assistant_text", index, text: block.text });
    });

    // Early stops: any tool_use in this response will never run, so answer it.
    const stopped = (reason: StopReason): AgentResult => {
      closeDanglingToolUses(messages, `response stopped (${raw})`);
      return finish(reason, raw);
    };
    if (raw === "end_turn" || raw === "stop_sequence") return stopped("end_turn");
    if (raw === "max_tokens") return stopped("max_tokens");
    if (raw === "refusal") return stopped("refusal");
    if (raw !== "tool_use") return stopped("other");

    const uses = response.content.filter(isToolUse);
    if (uses.length === 0) return finish("other", raw);

    // The user's stop wins over the cost cap: answer every tool_use, run nothing.
    if (opts.signal?.aborted) {
      closeDanglingToolUses(messages, "interrupted by the user");
      return finishInterrupted();
    }
    // The loop would continue here; stop first if the cost cap is reached.
    if (
      opts.maxCostUsd !== undefined &&
      thread.totalCostUsd !== null &&
      thread.totalCostUsd >= opts.maxCostUsd
    ) {
      closeDanglingToolUses(messages, "cost limit reached");
      return finish("max_cost", raw);
    }

    // Consecutive read-only tools overlap; a write tool runs alone. Results keep tool_use order.
    const results: ToolResultBlock[] = [];
    for (const batch of batchToolUses(uses, registry.get)) {
      // Interrupted: tools that have not started are answered, never run.
      if (opts.signal?.aborted) {
        results.push(...batch.map(notExecuted));
        continue;
      }
      const blocks = await Promise.all(
        batch.map(async (use) => {
          safeEmit({ type: "tool_call", id: use.id, name: use.name, input: use.input });
          const tool = registry.get(use.name);
          let outcome: ToolOutcome;
          let status: ToolCallStatus;
          const verdict =
            opts.requestApproval && tool && !tool.readOnly
              ? await approve(opts.requestApproval, use, opts.signal)
              : "accept";
          // Re-check after the wait: an accept that arrives together with an abort must not run.
          if (verdict === "accept" && !opts.signal?.aborted) {
            outcome = await runTool(tool, use.name, use.input, ctx);
            status = outcome.interrupted ? "interrupted" : outcome.isError ? "failed" : "completed";
          } else if (verdict === "accept" || verdict === "interrupted") {
            outcome = { content: NOT_EXECUTED, isError: true };
            status = "interrupted";
          } else {
            outcome = { content: verdict.content, isError: true };
            status = "declined";
          }
          safeEmit({
            type: "tool_result",
            id: use.id,
            name: use.name,
            content: outcome.content,
            isError: outcome.isError,
            status,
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
    // Finished results are kept; no further request is sent.
    if (opts.signal?.aborted) return finishInterrupted();
  }

  // Cap reached right after a turn whose tool_results were already appended.
  return finish("max_turns", raw);
}

const INTERRUPT_MARKER = "[The user interrupted this turn.]";
const NOT_EXECUTED = "Not executed: interrupted by the user";

function notExecuted(use: ToolUseBlock): ToolResultBlock {
  return { type: "tool_result", tool_use_id: use.id, is_error: true, content: NOT_EXECUTED };
}

/**
 * Fails closed: only a value whose decision is exactly "accept" gives "accept". A throw, a
 * rejection or any other shape is a decline. An abort ends the wait at once.
 */
async function approve(
  ask: RequestApprovalFn,
  use: ToolUseBlock,
  signal: AbortSignal | undefined,
): Promise<"accept" | "interrupted" | { content: string }> {
  if (signal?.aborted) return "interrupted";
  const ABORTED = Symbol("aborted");
  let onAbort = (): void => {};
  const aborted = new Promise<typeof ABORTED>((resolve) => {
    onAbort = () => resolve(ABORTED);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
  // Everything that touches the callback or its answer is inside the wrapper, so a throwing
  // getter is a decline too. The catch is attached right away: a late rejection after an
  // abandoned wait is handled. The callback gets a copy, so it cannot change what runs.
  const answer: Promise<"accept" | { content: string } | undefined> = (async () => {
    const d = (await ask(
      { id: use.id, name: use.name, input: structuredClone(use.input) },
      signal,
    )) as { decision?: unknown; reason?: unknown } | null | undefined;
    if (d?.decision === "accept") return "accept" as const;
    const reason = d?.decision === "decline" ? d.reason : undefined;
    const why = typeof reason === "string" && reason.trim() !== "" ? ` Reason: ${reason}` : "";
    return { content: `Declined by the user.${why}` };
  })().catch(() => undefined);
  try {
    const d = await Promise.race([answer, aborted]);
    if (d === ABORTED || signal?.aborted) return "interrupted";
    return d ?? { content: "Declined by the user." };
  } finally {
    signal?.removeEventListener("abort", onAbort);
  }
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
