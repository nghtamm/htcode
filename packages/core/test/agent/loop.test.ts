import type { MessageParam, MessagesRequest, MessagesResponse } from "@htcode/providers";
import { describe, expect, it, vi } from "vitest";
import { runAgent, type AgentEvent } from "../../src/agent/loop.js";
import { defaultTools } from "../../src/tools/registry.js";
import type { Tool } from "../../src/tools/types.js";

const usage = { input_tokens: 10, output_tokens: 5 };

function resp(content: MessagesResponse["content"], stop_reason: string): MessagesResponse {
  return { id: "msg", model: "m", content, stop_reason, usage };
}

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

  it("sends model, max_tokens, effort, system, 3 tools and no sampling params", async () => {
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
      expect(req.tools).toHaveLength(3);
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
    const b = (user.content as Array<Record<string, unknown>>)[0]!;
    expect(b.is_error).toBe(true);
    expect(b.content).toContain("Unknown tool");
  });

  it("returns is_error when a tool throws and keeps going", async () => {
    const boom: Tool = {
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
    const b = (requests[1]!.messages[2]!.content as Array<Record<string, unknown>>)[0]!;
    expect(b.is_error).toBe(true);
    expect(b.content).toContain("kaput");
  });

  it("stops on max_tokens without executing tools", async () => {
    const execute = vi.fn(async () => ({ content: "x", isError: false }));
    const tool: Tool = {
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
    expect(r.totalUsage).toEqual({ input_tokens: 20, output_tokens: 10 });
    expect(events.filter((e) => e.type === "turn_usage")).toHaveLength(2);
  });
});
