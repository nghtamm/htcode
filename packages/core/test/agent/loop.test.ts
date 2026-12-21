import type {
  MessageParam,
  MessagesRequest,
  MessagesResponse,
  ModelProvider,
  ModelStreamEvent,
  ToolResultBlock,
} from "@htcode/providers";
import { describe, expect, it, vi } from "vitest";
import { buildSystemPrompt } from "../../src/agent/system-prompt.js";
import { runAgent, type AgentEvent } from "../../src/agent/loop.js";
import { findUnpairedToolUses } from "../../src/agent/tool-pairing.js";
import { defaultTools } from "../../src/tools/registry.js";
import type { Tool } from "../../src/tools/types.js";
import { fakeMessage, providerFrom, text, toolUse } from "./helpers.js";

// Every call returns a different prompt, so a loop that rebuilt it per turn would be caught.
vi.mock("../../src/agent/system-prompt.js", async (importOriginal) => {
  const real = await importOriginal<typeof import("../../src/agent/system-prompt.js")>();
  let calls = 0;
  return { buildSystemPrompt: (cwd: string) => `${real.buildSystemPrompt(cwd)}\n#${++calls}` };
});

const resp = fakeMessage;

function script(responses: MessagesResponse[]) {
  const requests: MessagesRequest[] = [];
  const createMessage = vi.fn(async (req: MessagesRequest) => {
    // snapshot so later mutation of the history cannot affect assertions
    requests.push(structuredClone(req));
    const next = responses[requests.length - 1];
    if (!next) throw new Error("script exhausted");
    return next;
  });
  return { createMessage, requests };
}

function run(
  createMessage: (r: MessagesRequest) => Promise<MessagesResponse>,
  over: Partial<Parameters<typeof runAgent>[0]> = {},
) {
  const events: AgentEvent[] = [];
  const p = runAgent({
    provider: providerFrom(createMessage),
    tools: defaultTools(),
    cwd: process.cwd(),
    prompt: "hi",
    model: "test-model",
    maxTokens: 1000,
    effort: "high",
    maxTurns: 10,
    onEvent: (e) => events.push(e),
    ...over,
  });
  return { p, events };
}

/** Events of one type, narrowed. */
function ofType<T extends AgentEvent["type"]>(
  events: AgentEvent[],
  type: T,
): Extract<AgentEvent, { type: T }>[] {
  return events.filter((e): e is Extract<AgentEvent, { type: T }> => e.type === type);
}

/** The tool_result blocks of a message (none for string content). */
function resultsOf(m: MessageParam | undefined): ToolResultBlock[] {
  if (!m || typeof m.content === "string") return [];
  return m.content.flatMap((b) => (b.type === "tool_result" ? [b] : []));
}

function assertPaired(messages: MessageParam[]) {
  const results = new Set(messages.flatMap((m) => resultsOf(m).map((b) => b.tool_use_id)));
  for (const m of messages) {
    if (m.role === "assistant" && Array.isArray(m.content)) {
      for (const b of m.content) if (b.type === "tool_use") expect(results.has(b.id)).toBe(true);
    }
  }
}

describe("runAgent", () => {
  it("finishes in one turn on end_turn with text only", async () => {
    const { createMessage } = script([resp([text("done")], "end_turn")]);
    const { p, events } = run(createMessage);
    const r = await p;
    expect(r.stopReason).toBe("end_turn");
    expect(r.turns).toBe(1);
    expect(r.finalText).toBe("done");
    expect(events.filter((e) => e.type === "assistant_text")).toHaveLength(1);
  });

  it("preserves assistant content and batches tool_results in one user message", async () => {
    const content: MessagesResponse["content"] = [
      { type: "thinking", thinking: "hmm", signature: "sig123" },
      text("looking"),
      toolUse("t1", "read_file", { path: "package.json" }),
      toolUse("t2", "list_files", { path: "." }),
    ];
    const { createMessage, requests } = script([
      resp(content, "tool_use"),
      resp([text("ok")], "end_turn"),
    ]);
    const { p } = run(createMessage);
    const r = await p;
    expect(r.turns).toBe(2);
    const second = requests[1]!.messages;
    expect(second).toHaveLength(3);
    expect(second[1]).toEqual({ role: "assistant", content });
    const user = second[2]!;
    expect(user.role).toBe("user");
    expect(resultsOf(user).map((b) => [b.type, b.tool_use_id])).toEqual([
      ["tool_result", "t1"],
      ["tool_result", "t2"],
    ]);
  });

  it("sends model, max_tokens, effort, system, 6 tools and no sampling params", async () => {
    const { createMessage, requests } = script([
      resp([toolUse("t1", "list_files")], "tool_use"),
      resp([text("ok")], "end_turn"),
    ]);
    await run(createMessage).p;
    expect(requests).toHaveLength(2);
    for (const req of requests) {
      expect(req.model).toBe("test-model");
      expect(req.max_tokens).toBe(1000);
      expect(req.output_config?.effort).toBe("high");
      expect(typeof req.system).toBe("string");
      expect(req.tools).toHaveLength(6);
      expect(req).not.toHaveProperty("temperature");
      expect(req).not.toHaveProperty("top_p");
      expect(req).not.toHaveProperty("top_k");
    }
  });

  it("returns is_error for an unknown tool and keeps going", async () => {
    const { createMessage, requests } = script([
      resp([toolUse("t1", "nope")], "tool_use"),
      resp([text("ok")], "end_turn"),
    ]);
    const r = await run(createMessage).p;
    expect(r.stopReason).toBe("end_turn");
    const b = resultsOf(requests[1]!.messages[2])[0]!;
    expect(b.is_error).toBe(true);
    expect(b.content).toContain("Unknown tool");
  });

  it("names the tool in tool_call and tool_result events", async () => {
    const { createMessage } = script([
      resp([toolUse("t1", "nope")], "tool_use"),
      resp([text("ok")], "end_turn"),
    ]);
    const { p, events } = run(createMessage);
    await p;
    const tools = [...ofType(events, "tool_call"), ...ofType(events, "tool_result")];
    expect(tools.map((e) => [e.type, e.id, e.name])).toEqual([
      ["tool_call", "t1", "nope"],
      ["tool_result", "t1", "nope"],
    ]);
  });

  it("returns is_error when a tool throws and keeps going", async () => {
    const boom: Tool = {
      readOnly: false,
      definition: { name: "boom", description: "d", input_schema: { type: "object" } },
      execute: async () => {
        throw new Error("kaput");
      },
    };
    const { createMessage, requests } = script([
      resp([toolUse("t1", "boom")], "tool_use"),
      resp([text("ok")], "end_turn"),
    ]);
    const r = await run(createMessage, { tools: [boom] }).p;
    expect(r.stopReason).toBe("end_turn");
    const b = resultsOf(requests[1]!.messages[2])[0]!;
    expect(b.is_error).toBe(true);
    expect(b.content).toContain("kaput");
  });

  it("stops on max_tokens without executing tools", async () => {
    const execute = vi.fn(async () => ({ content: "x", isError: false }));
    const tool: Tool = {
      readOnly: false,
      definition: { name: "t", description: "d", input_schema: { type: "object" } },
      execute,
    };
    const { createMessage } = script([resp([toolUse("t1", "t")], "max_tokens")]);
    const r = await run(createMessage, { tools: [tool] }).p;
    expect(r.stopReason).toBe("max_tokens");
    expect(execute).not.toHaveBeenCalled();
  });

  it("stops on refusal", async () => {
    const { createMessage } = script([resp([text("no")], "refusal")]);
    const r = await run(createMessage).p;
    expect(r.stopReason).toBe("refusal");
    expect(r.rawStopReason).toBe("refusal");
  });

  it("maps unknown stop reasons to other and keeps the raw value", async () => {
    const { createMessage } = script([resp([text("x")], "pause_turn")]);
    const r = await run(createMessage).p;
    expect(r.stopReason).toBe("other");
    expect(r.rawStopReason).toBe("pause_turn");
  });

  it("stops at maxTurns with every tool_use paired", async () => {
    const { createMessage } = script([
      resp([toolUse("a", "list_files")], "tool_use"),
      resp([toolUse("b", "list_files")], "tool_use"),
      resp([toolUse("c", "list_files")], "tool_use"),
      resp([toolUse("d", "list_files")], "tool_use"),
    ]);
    const r = await run(createMessage, { maxTurns: 3 }).p;
    expect(r.stopReason).toBe("max_turns");
    expect(createMessage).toHaveBeenCalledTimes(3);
    expect(r.turns).toBe(3);
    assertPaired(r.messages);
  });

  it("sums usage and emits one turn_usage per turn", async () => {
    const { createMessage } = script([
      resp([toolUse("a", "list_files")], "tool_use"),
      resp([text("ok")], "end_turn"),
    ]);
    const { p, events } = run(createMessage);
    const r = await p;
    expect(r.totalUsage).toEqual({
      input_tokens: 20,
      output_tokens: 10,
      cache_read_input_tokens: 0,
      cache_creation_input_tokens: 0,
    });
    expect(events.filter((e) => e.type === "turn_usage")).toHaveLength(2);
  });

  const twoTurns = (usage?: Parameters<typeof resp>[2]) =>
    script([
      resp([toolUse("a", "list_files")], "tool_use", usage),
      resp([text("ok")], "end_turn", usage),
    ]);

  it("sends top-level cache_control ephemeral on every request", async () => {
    const { createMessage, requests } = twoTurns();
    await run(createMessage).p;
    expect(requests).toHaveLength(2);
    for (const r of requests) expect(r.cache_control).toEqual({ type: "ephemeral" });
  });

  it("builds system once and sends the same tools array every turn", async () => {
    // a call here proves the mock gives a new prompt per call
    expect(buildSystemPrompt("x")).not.toBe(buildSystemPrompt("x"));
    const sent: MessagesRequest[] = []; // not cloned: identity is checked
    const { createMessage, requests } = twoTurns();
    await run(async (req) => {
      sent.push(req);
      return createMessage(req);
    }).p;
    expect(sent).toHaveLength(2);
    expect(sent[1]!.system).toBe(sent[0]!.system);
    expect(sent[1]!.tools).toBe(sent[0]!.tools);
    expect(JSON.stringify(requests[1]!.tools)).toBe(JSON.stringify(requests[0]!.tools));
  });

  for (const reason of ["refusal", "pause_turn"] as const) {
    it(`closes two dangling tool_use blocks on ${reason} and leaves the assistant message as is`, async () => {
      const execute = vi.fn(async () => ({ content: "x", isError: false }));
      const t: Tool = {
        readOnly: true,
        definition: { name: "t", description: "d", input_schema: { type: "object" } },
        execute,
      };
      const content = [text("partial"), toolUse("a", "t"), toolUse("b", "t", { q: 1 })];
      const before = structuredClone(content);
      const { createMessage } = script([resp(content, reason)]);
      const r = await run(createMessage, { tools: [t] }).p;
      expect(r.stopReason).toBe(reason === "refusal" ? "refusal" : "other");
      expect(execute).not.toHaveBeenCalled();
      expect(r.messages).toHaveLength(3);
      expect(r.messages[1]).toEqual({ role: "assistant", content: before });
      expect(r.messages[2]).toEqual({
        role: "user",
        content: ["a", "b"].map((id) => ({
          type: "tool_result",
          tool_use_id: id,
          is_error: true,
          content: `Not executed: response stopped (${reason})`,
        })),
      });
      expect(findUnpairedToolUses(r.messages)).toEqual([]);
    });
  }

  it("emits per-turn cost and running total with the model name", async () => {
    const { createMessage } = twoTurns({ input_tokens: 50_000, output_tokens: 0 });
    const { p, events } = run(createMessage, { model: "claude-haiku-5-5" });
    const r = await p;
    const usage = ofType(events, "turn_usage");
    // The response's own model is reported next to the requested one.
    expect(usage[0]).toMatchObject({ model: "m", requestedModel: "claude-haiku-5-5" });
    expect(usage[0]!.costUsd).toBeCloseTo(0.005);
    expect(usage[1]!.totalCostUsd).toBeCloseTo(0.01);
    expect(r.totalCostUsd).toBeCloseTo(0.01);
  });

  it("sums cache fields into totalUsage", async () => {
    const { createMessage } = twoTurns({
      cache_read_input_tokens: 100,
      cache_creation_input_tokens: 50,
    });
    const r = await run(createMessage).p;
    expect(r.totalUsage.cache_read_input_tokens).toBe(200);
    expect(r.totalUsage.cache_creation_input_tokens).toBe(100);
  });

  it("reports null cost for an unknown model", async () => {
    const { createMessage } = twoTurns();
    const r = await run(createMessage, { model: "test-model" }).p;
    expect(r.totalCostUsd).toBeNull();
  });

  it("closes dangling tool_use on max_tokens and runs no tool", async () => {
    const execute = vi.fn(async () => ({ content: "edited", isError: false }));
    const edit: Tool = {
      readOnly: false,
      definition: { name: "edit_file", description: "d", input_schema: { type: "object" } },
      execute,
    };
    const { createMessage } = script([resp([toolUse("t1", "edit_file")], "max_tokens")]);
    const r = await run(createMessage, { tools: [edit] }).p;
    expect(r.stopReason).toBe("max_tokens");
    expect(findUnpairedToolUses(r.messages)).toEqual([]);
    expect(execute).not.toHaveBeenCalled();
  });

  it("stops with max_cost before the next request once the cap is reached", async () => {
    const execute = vi.fn(async () => ({ content: "ok", isError: false }));
    const t: Tool = {
      readOnly: false,
      definition: { name: "t", description: "d", input_schema: { type: "object" } },
      execute,
    };
    const turn = (id: string) =>
      resp([toolUse(id, "t")], "tool_use", { input_tokens: 0, output_tokens: 200_000 });
    const { createMessage, requests } = script([turn("t1"), turn("t2"), turn("t3")]);
    const r = await run(createMessage, {
      tools: [t],
      model: "claude-haiku-5-5",
      maxCostUsd: 0.15,
    }).p;
    expect(requests).toHaveLength(2);
    expect(r.stopReason).toBe("max_cost");
    expect(execute).toHaveBeenCalledTimes(1);
    expect(findUnpairedToolUses(r.messages)).toEqual([]);
    assertPaired(r.messages);
  });

  it("returns end_turn when the response crossing the cap has nothing to run", async () => {
    const { createMessage } = script([
      resp([text("done")], "end_turn", {
        input_tokens: 0,
        output_tokens: 200_000,
      }),
    ]);
    const r = await run(createMessage, { model: "claude-haiku-5-5", maxCostUsd: 0.05 }).p;
    expect(r.stopReason).toBe("end_turn");
  });

  it("throws before any request when maxCostUsd is set and the model has no price", async () => {
    const { createMessage } = script([]);
    await expect(run(createMessage, { maxCostUsd: 1 }).p).rejects.toThrow(/no pricing/);
    await expect(run(createMessage, { maxCostUsd: 1 }).p).rejects.toThrow(
      /--max-cost.*claude-haiku-5-5.*claude-sonnet-5-5.*claude-opus-5-5/,
    );
    expect(createMessage).not.toHaveBeenCalled();
  });
});

describe("parallel read-only tools", () => {
  const out = (content: string) => ({ content, isError: false });
  function mk(
    name: string,
    readOnly: boolean,
    run: () => Promise<void> = async () => {},
    log: string[] = [],
  ): Tool {
    return {
      readOnly,
      definition: { name, description: name, input_schema: { type: "object", properties: {} } },
      async execute() {
        log.push(`${name}:start`);
        await run();
        log.push(`${name}:end`);
        return out(name);
      },
    };
  }
  const twoCalls = (a: string, b: string, c?: string) =>
    resp([toolUse("1", a), toolUse("2", b), ...(c ? [toolUse("3", c)] : [])], "tool_use");
  const done = resp([text("ok")], "end_turn");

  it("runs consecutive read-only tools concurrently", async () => {
    let started = 0;
    let release!: () => void;
    const barrier = new Promise<void>((r) => (release = r));
    const wait = async () => {
      started++;
      if (started === 2) release();
      await barrier;
    };
    const tools = [mk("r1", true, wait), mk("r2", true, wait)];
    const { createMessage } = script([twoCalls("r1", "r2"), done]);
    const r = await run(createMessage, { tools }).p;
    expect(r.stopReason).toBe("end_turn");
    expect(started).toBe(2);
  }, 1000);

  it("runs a write tool alone, after earlier reads and before later reads", async () => {
    const log: string[] = [];
    const tick = () => new Promise<void>((r) => setTimeout(r, 5));
    const tools = [mk("r1", true, tick, log), mk("w", false, tick, log), mk("r2", true, tick, log)];
    const { createMessage } = script([twoCalls("r1", "w", "r2"), done]);
    await run(createMessage, { tools }).p;
    expect(log).toEqual(["r1:start", "r1:end", "w:start", "w:end", "r2:start", "r2:end"]);
  });

  it("returns results in tool_use order even when a later read finishes first", async () => {
    const tools = [
      mk("r1", true, () => new Promise<void>((r) => setTimeout(r, 30))),
      mk("r2", true),
    ];
    const { createMessage } = script([twoCalls("r1", "r2"), done]);
    const { p, events } = run(createMessage, { tools });
    const r = await p;
    expect(resultsOf(r.messages[2]).map((b) => [b.tool_use_id, b.content])).toEqual([
      ["1", "r1"],
      ["2", "r2"],
    ]);
    const order = ofType(events, "tool_result").map((e) => e.id);
    expect(order).toEqual(["2", "1"]);
  });

  it("pairs both results when one read tool throws in a batch", async () => {
    const boom: Tool = {
      readOnly: true,
      definition: { name: "r1", description: "r1", input_schema: { type: "object" } },
      execute: async () => {
        throw new Error("kaput");
      },
    };
    const { createMessage } = script([twoCalls("r1", "r2"), done]);
    const r = await run(createMessage, { tools: [boom, mk("r2", true)] }).p;
    expect(r.stopReason).toBe("end_turn");
    assertPaired(r.messages);
    expect(
      resultsOf(r.messages[2]).map((b) => [b.tool_use_id, b.content, b.is_error ?? false]),
    ).toEqual([
      ["1", "Tool r1 failed: kaput", true],
      ["2", "r2", false],
    ]);
  });

  it("answers an unknown tool inside a read batch without splitting the batch", async () => {
    let started = 0;
    let release!: () => void;
    const barrier = new Promise<void>((r) => (release = r));
    const wait = async () => {
      started++;
      if (started === 2) release();
      await barrier; // r1 waits for r2: only resolves if both run in the same batch
    };
    const tools = [mk("r1", true, wait), mk("r2", true, wait)];
    const { createMessage } = script([twoCalls("r1", "nope", "r2"), done]);
    const r = await run(createMessage, { tools }).p;
    expect(r.stopReason).toBe("end_turn");
    expect(
      resultsOf(r.messages[2]).map((b) => [b.tool_use_id, b.content, b.is_error ?? false]),
    ).toEqual([
      ["1", "r1", false],
      ["2", "Unknown tool: nope", true],
      ["3", "r2", false],
    ]);
  }, 1000);

  it("keeps the history paired when a listener throws on assistant_text or turn_usage", async () => {
    const seen: string[] = [];
    const { createMessage } = script([
      resp([text("looking"), toolUse("1", "r1"), toolUse("2", "r2")], "tool_use"),
      done,
    ]);
    const r = await run(createMessage, {
      tools: [mk("r1", true), mk("r2", true)],
      onEvent: (e) => {
        if (e.type !== "assistant_text" && e.type !== "turn_usage") return;
        seen.push(e.type);
        throw new Error("listener broke");
      },
    }).p;
    expect(seen).toEqual(["turn_usage", "assistant_text", "turn_usage", "assistant_text"]);
    expect(r.stopReason).toBe("end_turn");
    expect(findUnpairedToolUses(r.messages)).toEqual([]);
    expect(resultsOf(r.messages[2]).map((b) => b.tool_use_id)).toEqual(["1", "2"]);
  });

  it("still pairs every tool_use when an event listener throws inside a batch", async () => {
    const tools = [mk("r1", true), mk("r2", true)];
    const { createMessage } = script([twoCalls("r1", "r2"), done]);
    const r = await runAgent({
      provider: providerFrom(createMessage),
      tools,
      cwd: process.cwd(),
      prompt: "hi",
      model: "test-model",
      maxTokens: 1000,
      effort: "high",
      maxTurns: 10,
      onEvent: (e) => {
        if (e.type === "tool_call" || e.type === "tool_result") throw new Error("listener broke");
      },
    });
    expect(r.stopReason).toBe("end_turn");
    assertPaired(r.messages);
    expect(resultsOf(r.messages[2]).map((b) => [b.tool_use_id, b.content])).toEqual([
      ["1", "r1"],
      ["2", "r2"],
    ]);
  });
});

describe("streaming", () => {
  // Any provider passed through `over` replaces the one built from this.
  const createUnused = async (): Promise<MessagesResponse> => {
    throw new Error("unused");
  };

  it("emits text_delta before assistant_text with the same index", async () => {
    const { createMessage } = script([
      resp([{ type: "thinking", thinking: "hmm", signature: "s" }, text("Hello")], "end_turn"),
    ]);
    const { p, events } = run(createMessage);
    await p;
    const types = events.map((e) => e.type);
    expect(types.indexOf("text_delta")).toBeLessThan(types.indexOf("assistant_text"));
    expect(ofType(events, "text_delta")).toEqual([{ type: "text_delta", index: 1, text: "Hello" }]);
    expect(ofType(events, "assistant_text")).toEqual([
      { type: "assistant_text", index: 1, text: "Hello" },
    ]);
  });

  describe("a stream that fails mid-response", () => {
    const boom = new Error("stream broke");

    /** Streams message_start and one delta, then throws; records the requests it received. */
    function failing(startUsage: Parameters<typeof resp>[2] = {}) {
      // Not cloned: the live history array is inspected after the run has failed.
      const requests: MessagesRequest[] = [];
      const provider: ModelProvider = {
        async *stream(req): AsyncGenerator<ModelStreamEvent> {
          requests.push(req);
          yield { type: "message_start", model: "m", usage: resp([], null, startUsage).usage };
          yield { type: "text_delta", index: 0, text: "par" };
          throw boom;
        },
      };
      return { provider, requests };
    }

    it("appends nothing and runs no tool when the stream fails mid-response", async () => {
      const { provider, requests } = failing();
      const execute = vi.fn(async () => ({ content: "ran", isError: false }));
      const tool: Tool = {
        readOnly: true,
        definition: {
          name: "t",
          description: "t",
          input_schema: { type: "object", properties: {} },
        },
        execute,
      };
      await expect(run(createUnused, { provider, tools: [tool] }).p).rejects.toBe(boom);
      // The history sent to the provider holds only the user prompt: nothing was appended.
      expect(requests).toHaveLength(1);
      expect(requests[0]!.messages).toEqual([{ role: "user", content: "hi" }]);
      expect(execute).not.toHaveBeenCalled();
    });

    it("adds the input tokens of a failed stream to the totals", async () => {
      const { provider } = failing({ input_tokens: 100, output_tokens: 1 });
      const { p, events } = run(createUnused, { provider, model: "claude-haiku-5-5" });
      await expect(p).rejects.toBe(boom);
      const usage = ofType(events, "turn_usage");
      expect(usage).toHaveLength(1);
      expect(usage[0]).toMatchObject({ turn: 1, incomplete: true, usage: { input_tokens: 100 } });
      expect(usage[0]!.costUsd).toBeGreaterThan(0);
    });

    it("marks complete turns with incomplete: false", async () => {
      const { createMessage } = script([resp([text("ok")], "end_turn")]);
      const { p, events } = run(createMessage);
      await p;
      expect(ofType(events, "turn_usage").map((e) => e.incomplete)).toEqual([false]);
    });
  });

  it("throws when the stream ends without a message event", async () => {
    const provider: ModelProvider = {
      async *stream(): AsyncGenerator<ModelStreamEvent> {
        yield { type: "text_delta", index: 0, text: "x" };
      },
    };
    await expect(run(createUnused, { provider }).p).rejects.toThrow(
      "model stream ended without a message",
    );
  });
});
