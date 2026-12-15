import type { MessageParam, MessagesRequest, MessagesResponse } from "@htcode/providers";
import { describe, expect, it, vi } from "vitest";
import { runAgent, type AgentEvent } from "../../src/agent/loop.js";
import { findUnpairedToolUses } from "../../src/agent/tool-pairing.js";
import { fakeMessage } from "./helpers.js";
import { defaultTools } from "../../src/tools/registry.js";
import type { Tool } from "../../src/tools/types.js";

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
    createMessage,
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

function toolUse(id: string, name: string, input: unknown = {}) {
  return { type: "tool_use", id, name, input };
}

function assertPaired(messages: MessageParam[]) {
  const results = new Set<string>();
  for (const m of messages) {
    if (m.role === "user" && Array.isArray(m.content)) {
      for (const b of m.content) if (b.type === "tool_result") results.add(b.tool_use_id as string);
    }
  }
  for (const m of messages) {
    if (m.role === "assistant" && Array.isArray(m.content)) {
      for (const b of m.content)
        if (b.type === "tool_use") expect(results.has(b.id as string)).toBe(true);
    }
  }
}

describe("runAgent", () => {
  it("finishes in one turn on end_turn with text only", async () => {
    const { createMessage } = script([resp([{ type: "text", text: "done" }], "end_turn")]);
    const { p, events } = run(createMessage);
    const r = await p;
    expect(r.stopReason).toBe("end_turn");
    expect(r.turns).toBe(1);
    expect(r.finalText).toBe("done");
    expect(events.filter((e) => e.type === "assistant_text")).toHaveLength(1);
  });

  it("preserves assistant content and batches tool_results in one user message", async () => {
    const content = [
      { type: "thinking", thinking: "hmm", signature: "sig123" },
      { type: "text", text: "looking" },
      toolUse("t1", "read_file", { path: "package.json" }),
      toolUse("t2", "list_files", { path: "." }),
    ];
    const { createMessage, requests } = script([
      resp(content, "tool_use"),
      resp([{ type: "text", text: "ok" }], "end_turn"),
    ]);
    const { p } = run(createMessage);
    const r = await p;
    expect(r.turns).toBe(2);
    const second = requests[1]!.messages;
    expect(second).toHaveLength(3);
    expect(second[1]).toEqual({ role: "assistant", content });
    const user = second[2]!;
    expect(user.role).toBe("user");
    const blocks = user.content as Array<{ type: string; tool_use_id: string }>;
    expect(blocks.map((b) => [b.type, b.tool_use_id])).toEqual([
      ["tool_result", "t1"],
      ["tool_result", "t2"],
    ]);
  });

  it("sends model, max_tokens, effort, system, 6 tools and no sampling params", async () => {
    const { createMessage, requests } = script([
      resp([toolUse("t1", "list_files")], "tool_use"),
      resp([{ type: "text", text: "ok" }], "end_turn"),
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
      resp([{ type: "text", text: "ok" }], "end_turn"),
    ]);
    const r = await run(createMessage).p;
    expect(r.stopReason).toBe("end_turn");
    const user = requests[1]!.messages[2]!;
    const b = (user.content as unknown as Array<Record<string, unknown>>)[0]!;
    expect(b.is_error).toBe(true);
    expect(b.content).toContain("Unknown tool");
  });

  it("names the tool in tool_call and tool_result events", async () => {
    const { createMessage } = script([
      resp([toolUse("t1", "nope")], "tool_use"),
      resp([{ type: "text", text: "ok" }], "end_turn"),
    ]);
    const { p, events } = run(createMessage);
    await p;
    const tools = events.filter((e) => e.type === "tool_call" || e.type === "tool_result");
    expect(
      tools.map((e) => [e.type, (e as { id: string }).id, (e as { name: string }).name]),
    ).toEqual([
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
      resp([{ type: "text", text: "ok" }], "end_turn"),
    ]);
    const r = await run(createMessage, { tools: [boom] }).p;
    expect(r.stopReason).toBe("end_turn");
    const b = (requests[1]!.messages[2]!.content as unknown as Array<Record<string, unknown>>)[0]!;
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
    const { createMessage } = script([resp([{ type: "text", text: "no" }], "refusal")]);
    const r = await run(createMessage).p;
    expect(r.stopReason).toBe("refusal");
    expect(r.rawStopReason).toBe("refusal");
  });

  it("maps unknown stop reasons to other and keeps the raw value", async () => {
    const { createMessage } = script([resp([{ type: "text", text: "x" }], "pause_turn")]);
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
      resp([{ type: "text", text: "ok" }], "end_turn"),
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
      resp([{ type: "text", text: "ok" }], "end_turn", usage),
    ]);

  it("sends top-level cache_control ephemeral on every request", async () => {
    const { createMessage, requests } = twoTurns();
    await run(createMessage).p;
    expect(requests).toHaveLength(2);
    for (const r of requests) expect(r.cache_control).toEqual({ type: "ephemeral" });
  });

  it("keeps system and tools byte-identical across turns", async () => {
    const { createMessage, requests } = twoTurns();
    await run(createMessage).p;
    expect(JSON.stringify(requests[0]!.system)).toBe(JSON.stringify(requests[1]!.system));
    expect(JSON.stringify(requests[0]!.tools)).toBe(JSON.stringify(requests[1]!.tools));
  });

  it("emits per-turn cost and running total with the model name", async () => {
    const { createMessage } = twoTurns({ input_tokens: 50_000, output_tokens: 0 });
    const { p, events } = run(createMessage, { model: "claude-haiku-5-5" });
    const r = await p;
    const usage = events.filter((e) => e.type === "turn_usage");
    // The response's own model is reported next to the requested one.
    expect(usage[0]).toMatchObject({ model: "m", requestedModel: "claude-haiku-5-5" });
    expect((usage[0] as { costUsd: number }).costUsd).toBeCloseTo(0.005);
    expect((usage[1] as { totalCostUsd: number }).totalCostUsd).toBeCloseTo(0.01);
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
      resp([{ type: "text", text: "done" }], "end_turn", {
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
    } as Tool;
  }
  const twoCalls = (a: string, b: string, c?: string) =>
    resp([toolUse("1", a), toolUse("2", b), ...(c ? [toolUse("3", c)] : [])], "tool_use");
  const done = resp([{ type: "text", text: "ok" }], "end_turn");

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
    const results = (r.messages[2]!.content as Array<{ tool_use_id: string; content: string }>).map(
      (b) => [b.tool_use_id, b.content],
    );
    expect(results).toEqual([
      ["1", "r1"],
      ["2", "r2"],
    ]);
    const order = events
      .filter((e) => e.type === "tool_result")
      .map((e) => (e as { id: string }).id);
    expect(order).toEqual(["2", "1"]);
  });

  it("still pairs every tool_use when an event listener throws inside a batch", async () => {
    const tools = [mk("r1", true), mk("r2", true)];
    const { createMessage } = script([twoCalls("r1", "r2"), done]);
    const r = await runAgent({
      createMessage,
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
    const results = (r.messages[2]!.content as Array<{ tool_use_id: string; content: string }>).map(
      (b) => [b.tool_use_id, b.content],
    );
    expect(results).toEqual([
      ["1", "r1"],
      ["2", "r2"],
    ]);
  });
});
