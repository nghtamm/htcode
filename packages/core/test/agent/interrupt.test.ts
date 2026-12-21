import type {
  MessagesRequest,
  MessagesResponse,
  ModelProvider,
  ModelStreamEvent,
} from "@htcode/providers";
import { describe, expect, it } from "vitest";
import { runAgent, type AgentEvent } from "../../src/agent/loop.js";
import { findUnpairedToolUses } from "../../src/agent/tool-pairing.js";
import { createThreadState } from "../../src/agent/thread-state.js";
import { ok, type Tool, type ToolOutcome } from "../../src/tools/types.js";
import { fakeMessage, text, toolUse } from "./helpers.js";

const NOT_EXECUTED = "Not executed: interrupted by the user";

/** A step is a complete response, or "hang": stream message_start and a delta, then wait for abort. */
type Step = MessagesResponse | "hang";

function scripted(steps: Step[]) {
  const requests: MessagesRequest[] = [];
  const provider: ModelProvider = {
    async *stream(req, opts): AsyncGenerator<ModelStreamEvent> {
      requests.push(structuredClone(req));
      const step = steps[requests.length - 1];
      if (!step) throw new Error("script exhausted");
      if (step === "hang") {
        yield { type: "message_start", model: "m", usage: fakeMessage([], "end_turn").usage };
        yield { type: "text_delta", index: 0, text: "par" };
        await new Promise<void>((_, reject) => {
          const fail = () => reject(new Error("request aborted"));
          if (opts?.signal?.aborted) fail();
          else opts?.signal?.addEventListener("abort", fail, { once: true });
        });
        return;
      }
      yield { type: "message_start", model: step.model, usage: step.usage };
      yield { type: "message", message: step };
    },
  };
  return { provider, requests };
}

/** A write tool (runs alone, in order) that records its calls and may do something while running. */
function writeTool(name: string, calls: string[], during?: () => void): Tool {
  return {
    readOnly: false,
    definition: { name, description: name, input_schema: { type: "object", properties: {} } },
    async execute(): Promise<ToolOutcome> {
      calls.push(name);
      during?.();
      return ok(`${name} done`);
    },
  };
}

function run(
  provider: ModelProvider,
  tools: Tool[],
  signal: AbortSignal | undefined,
  over: Partial<Parameters<typeof runAgent>[0]> = {},
) {
  const events: AgentEvent[] = [];
  const p = runAgent({
    provider,
    tools,
    cwd: process.cwd(),
    prompt: "hi",
    model: "test-model",
    maxTokens: 1000,
    effort: "low",
    maxTurns: 10,
    signal,
    onEvent: (e) => events.push(e),
    ...over,
  });
  return { p, events };
}

describe("interrupt", () => {
  it("returns interrupted and drops the partial response when aborted mid-stream", async () => {
    const ac = new AbortController();
    const { provider } = scripted(["hang"]);
    const seen: AgentEvent[] = [];
    // abort as soon as the first delta shows up
    const r = await run(provider, [], ac.signal, {
      onEvent: (e) => {
        seen.push(e);
        if (e.type === "text_delta") ac.abort();
      },
    }).p;
    expect(r.stopReason).toBe("interrupted");
    expect(r.rawStopReason).toBe("interrupted");
    expect(r.messages).toEqual([
      { role: "user", content: "hi" },
      { role: "user", content: "[The user interrupted this turn.]" },
    ]);
    const usage = seen.filter((e) => e.type === "turn_usage");
    expect(usage).toHaveLength(1);
    expect(usage[0]).toMatchObject({ incomplete: true });
    expect(r.totalUsage.input_tokens).toBe(10);
  });

  it("pairs every tool_use when aborted during the first of three writes", async () => {
    const ac = new AbortController();
    const calls: string[] = [];
    const tools = [
      writeTool("w1", calls, () => ac.abort()),
      writeTool("w2", calls),
      writeTool("w3", calls),
    ];
    const { provider, requests } = scripted([
      fakeMessage([toolUse("a", "w1"), toolUse("b", "w2"), toolUse("c", "w3")], "tool_use"),
    ]);
    const { p, events } = run(provider, tools, ac.signal);
    const r = await p;
    expect(r.stopReason).toBe("interrupted");
    expect(calls).toEqual(["w1"]);
    expect(requests).toHaveLength(1);
    expect(findUnpairedToolUses(r.messages)).toEqual([]);
    const last = r.messages.at(-2)!; // the marker follows the results
    expect(last.role).toBe("user");
    expect(last.content).toEqual([
      { type: "tool_result", tool_use_id: "a", content: "w1 done" },
      { type: "tool_result", tool_use_id: "b", is_error: true, content: NOT_EXECUTED },
      { type: "tool_result", tool_use_id: "c", is_error: true, content: NOT_EXECUTED },
    ]);
    expect(events.filter((e) => e.type === "tool_call")).toHaveLength(1);
    expect(events.filter((e) => e.type === "tool_result")).toMatchObject([
      { id: "a", status: "completed" },
    ]);
  });

  it("sends no request when the signal is already aborted", async () => {
    const ac = new AbortController();
    ac.abort();
    const { provider, requests } = scripted([fakeMessage([text("x")], "end_turn")]);
    const r = await run(provider, [], ac.signal).p;
    expect(r.stopReason).toBe("interrupted");
    expect(r.turns).toBe(0);
    expect(requests).toHaveLength(0);
    expect(r.messages).toEqual([]);
  });

  it("continues the thread after an interrupt", async () => {
    const thread = createThreadState(process.cwd());
    const ac = new AbortController();
    const first = scripted(["hang"]);
    const r1 = await runAgent({
      provider: first.provider,
      tools: [],
      cwd: process.cwd(),
      thread,
      prompt: "one",
      model: "test-model",
      maxTokens: 1000,
      effort: "low",
      maxTurns: 10,
      signal: ac.signal,
      onEvent: (e) => {
        if (e.type === "text_delta") ac.abort();
      },
    });
    expect(r1.stopReason).toBe("interrupted");
    const second = scripted([fakeMessage([text("ok")], "end_turn")]);
    const r2 = await run(second.provider, [], new AbortController().signal, {
      thread,
      prompt: "two",
    }).p;
    expect(r2.stopReason).toBe("end_turn");
    expect(second.requests[0]!.messages).toEqual([
      { role: "user", content: "one" },
      { role: "user", content: "[The user interrupted this turn.]" },
      { role: "user", content: "two" },
    ]);
  });

  it("answers every tool_use as not executed when aborted before any tool started", async () => {
    const ac = new AbortController();
    const calls: string[] = [];
    const provider: ModelProvider = {
      async *stream(): AsyncGenerator<ModelStreamEvent> {
        const message = fakeMessage([toolUse("a", "w1"), toolUse("b", "w2")], "tool_use");
        yield { type: "message_start", model: message.model, usage: message.usage };
        ac.abort();
        yield { type: "message", message };
      },
    };
    const { p, events } = run(
      provider,
      [writeTool("w1", calls), writeTool("w2", calls)],
      ac.signal,
    );
    const r = await p;
    expect(r.stopReason).toBe("interrupted");
    expect(calls).toEqual([]);
    expect(events.some((e) => e.type === "tool_call" || e.type === "tool_result")).toBe(false);
    expect(r.messages).toHaveLength(4); // prompt, assistant, results, marker
    expect(r.messages[1]!.role).toBe("assistant");
    expect(r.messages[2]!.content).toEqual([
      { type: "tool_result", tool_use_id: "a", is_error: true, content: NOT_EXECUTED },
      { type: "tool_result", tool_use_id: "b", is_error: true, content: NOT_EXECUTED },
    ]);
  });

  it("returns end_turn when the complete response is already end_turn at abort time", async () => {
    const ac = new AbortController();
    const provider: ModelProvider = {
      async *stream(): AsyncGenerator<ModelStreamEvent> {
        const message = fakeMessage([text("done")], "end_turn");
        yield { type: "message_start", model: message.model, usage: message.usage };
        ac.abort();
        yield { type: "message", message };
      },
    };
    const r = await run(provider, [], ac.signal).p;
    expect(r.stopReason).toBe("end_turn");
    expect(r.finalText).toBe("done");
  });

  it("keeps the results and sends no further request when aborted during the last batch", async () => {
    const ac = new AbortController();
    const calls: string[] = [];
    const { provider, requests } = scripted([
      fakeMessage([toolUse("a", "w1")], "tool_use"),
      fakeMessage([text("never")], "end_turn"),
    ]);
    const r = await run(provider, [writeTool("w1", calls, () => ac.abort())], ac.signal).p;
    expect(r.stopReason).toBe("interrupted");
    expect(requests).toHaveLength(1);
    expect(r.messages.at(-2)!.content).toEqual([
      { type: "tool_result", tool_use_id: "a", content: "w1 done" },
    ]);
  });

  it("rethrows a stream error when the signal is not aborted", async () => {
    const provider: ModelProvider = {
      // eslint-disable-next-line require-yield
      async *stream(): AsyncGenerator<ModelStreamEvent> {
        throw new Error("boom");
      },
    };
    await expect(run(provider, [], new AbortController().signal).p).rejects.toThrow("boom");
  });

  it("maps tool results to interrupted, failed and completed", async () => {
    const mk = (name: string, outcome: ToolOutcome): Tool => ({
      readOnly: true,
      definition: { name, description: name, input_schema: { type: "object", properties: {} } },
      execute: async () => outcome,
    });
    const tools = [
      mk("cut", { content: "cut", isError: true, interrupted: true }),
      mk("bad", { content: "bad", isError: true }),
      mk("good", ok("good")),
    ];
    const { provider } = scripted([
      fakeMessage([toolUse("a", "cut"), toolUse("b", "bad"), toolUse("c", "good")], "tool_use"),
      fakeMessage([text("x")], "end_turn"),
    ]);
    const { p, events } = run(provider, tools, undefined);
    await p;
    const statuses = events.flatMap((e) => (e.type === "tool_result" ? [e.status] : []));
    expect(statuses).toEqual(["interrupted", "failed", "completed"]);
  });

  it("lets the interrupt win over a used-up cost cap at the start", async () => {
    const thread = createThreadState(process.cwd());
    thread.totalCostUsd = 1;
    const { provider, requests } = scripted([fakeMessage([text("x")], "end_turn")]);
    const r = await run(provider, [], AbortSignal.abort(), {
      thread,
      model: "claude-haiku-5-5",
      maxCostUsd: 0.5,
    }).p;
    expect(r.stopReason).toBe("interrupted");
    expect(r.turns).toBe(0);
    expect(r.messages).toEqual([]);
    expect(requests).toHaveLength(0);
  });

  it("lets the interrupt win over the cost cap after a tool_use response", async () => {
    const ac = new AbortController();
    const calls: string[] = [];
    const provider: ModelProvider = {
      async *stream(): AsyncGenerator<ModelStreamEvent> {
        const message = fakeMessage([toolUse("a", "w1")], "tool_use");
        yield { type: "message_start", model: message.model, usage: message.usage };
        ac.abort();
        yield { type: "message", message };
      },
    };
    const r = await run(provider, [writeTool("w1", calls)], ac.signal, {
      model: "claude-haiku-5-5",
      maxCostUsd: 0.0000001,
    }).p;
    expect(r.stopReason).toBe("interrupted");
    expect(calls).toEqual([]);
    expect(r.messages.at(-2)!.content).toEqual([
      { type: "tool_result", tool_use_id: "a", is_error: true, content: NOT_EXECUTED },
    ]);
  });

  it("continues with fully paired history after an abort during tools", async () => {
    const thread = createThreadState(process.cwd());
    const ac = new AbortController();
    const first = scripted([fakeMessage([toolUse("a", "w1"), toolUse("b", "w2")], "tool_use")]);
    const r1 = await run(
      first.provider,
      [writeTool("w1", [], () => ac.abort()), writeTool("w2", [])],
      ac.signal,
      {
        thread,
      },
    ).p;
    expect(r1.stopReason).toBe("interrupted");
    const second = scripted([fakeMessage([text("ok")], "end_turn")]);
    const r2 = await run(second.provider, [], new AbortController().signal, {
      thread,
      prompt: "two",
    }).p;
    expect(r2.stopReason).toBe("end_turn");
    expect(findUnpairedToolUses(second.requests[0]!.messages)).toEqual([]);
  });
});
