import { describe, expect, it } from "vitest";
import {
  APIError,
  APIUserAbortError,
  createAnthropicProvider,
  type Usage,
} from "@htcode/providers";
import type { AgentEvent, AgentResult } from "../../src/agent/loop.js";
import {
  createEventPrinter,
  formatError,
  formatEvent,
  formatSummary,
  turnTokens,
} from "../../src/cli/print.js";

describe("formatError", () => {
  it("formats API errors with the status once, the error type and the api message", () => {
    const body = { type: "error", error: { type: "rate_limit_error", message: "slow down" } };
    expect(formatError(APIError.generate(429, body, undefined, new Headers()))).toBe(
      "API error 429 rate_limit_error: slow down",
    );
  });

  it("falls back to the error message when the body has no error type", () => {
    expect(formatError(APIError.generate(500, undefined, "oops", new Headers()))).toBe(
      "API error 500: 500 oops",
    );
  });

  it("formats an aborted request without calling it a connection error", () => {
    expect(formatError(new APIUserAbortError())).toBe("Request aborted.");
  });

  it("formats connection errors without an http status and keeps the cause code", async () => {
    const provider = createAnthropicProvider({
      apiKey: "k",
      maxRetries: 0,
      fetch: (async () => {
        throw Object.assign(new Error("getaddrinfo failed"), { code: "ENOTFOUND" });
      }) as unknown as typeof fetch,
    });
    const err = await (async () => {
      for await (const _ of provider.stream({ model: "m", max_tokens: 1, messages: [] }));
    })().catch((e) => e);
    expect(err).toBeInstanceOf(APIError);
    expect(formatError(err)).toBe(
      "Connection error: Connection to api.anthropic.com failed: ENOTFOUND",
    );
  });

  it("prints a mid-stream error without 'API error 0'", () => {
    // An SSE error event has no HTTP status: the response itself was 200.
    const body = { type: "error", error: { type: "overloaded_error", message: "Overloaded" } };
    const err = new APIError(undefined, body, undefined, new Headers(), "overloaded_error");
    expect(formatError(err)).toBe("API error overloaded_error: Overloaded");
  });

  it("formats other errors without a stack", () => {
    const out = formatError(new Error("boom"));
    expect(out).toBe("Error: boom");
    expect(out).not.toContain("    at ");
  });
});

describe("formatEvent", () => {
  it("truncates long tool input to 120 chars", () => {
    const line = formatEvent({
      type: "tool_call",
      id: "1",
      name: "read_file",
      input: { p: "a".repeat(500) },
    });
    expect(line).not.toContain("\n");
    expect(line.length).toBeLessThan(200);
  });
});

describe("streamed text", () => {
  it("prints a delta as its text and assistant_text as an empty line end", () => {
    expect(formatEvent({ type: "text_delta", index: 0, text: "Hel" })).toBe("Hel");
    expect(formatEvent({ type: "assistant_text", index: 0, text: "Hello" })).toBe("");
  });
});

describe("createEventPrinter", () => {
  function printed(events: AgentEvent[]): string {
    let out = "";
    const print = createEventPrinter({ write: (s: string) => (out += s) });
    for (const e of events) print(e);
    return out;
  }
  const delta = (text: string): AgentEvent => ({ type: "text_delta", index: 0, text });
  const usage = {
    type: "turn_usage",
    turn: 1,
    model: "m",
    requestedModel: "m",
    usage: { input_tokens: 1, output_tokens: 0 } as Usage,
    costUsd: null,
    totalCostUsd: null,
  } as const;

  it("prints streamed text once and ends the line on assistant_text", () => {
    const out = printed([
      delta("Hel"),
      delta("lo"),
      { type: "assistant_text", index: 0, text: "Hello" },
    ]);
    expect(out).toBe("Hello\n");
  });

  it("ends a partial line before the next event when the stream failed after some text", () => {
    const out = printed([delta("par"), { ...usage, incomplete: true }]);
    expect(out.startsWith("par\n[turn 1 m]")).toBe(true);
    expect(out.endsWith("\n")).toBe(true);
  });

  it("adds no blank line when no text was written", () => {
    expect(printed([{ ...usage, incomplete: false }]).startsWith("[turn 1 m]")).toBe(true);
  });
});

describe("tool lines", () => {
  it("names the tool and a short id on call and result lines", () => {
    const id = "toolu_01A09q90qw90lq917835";
    expect(formatEvent({ type: "tool_call", id, name: "grep", input: { pattern: "x" } })).toBe(
      '> grep#917835 {"pattern":"x"}',
    );
    expect(
      formatEvent({
        type: "tool_result",
        id,
        name: "grep",
        content: "a\nb",
        isError: false,
        status: "completed",
      }),
    ).toBe("< result grep#917835: a b");
    expect(
      formatEvent({
        type: "tool_result",
        id,
        name: "bash",
        content: "boom",
        isError: true,
        status: "failed",
      }),
    ).toBe("! error bash#917835: boom");
  });
});

describe("turnTokens", () => {
  it("maps usage to per-turn tokens with null cache fields as 0", () => {
    const usage = {
      input_tokens: 1,
      output_tokens: 2,
      cache_read_input_tokens: null,
      cache_creation_input_tokens: 4,
    } as Usage;
    expect(turnTokens(usage)).toEqual({
      input_tokens: 1,
      output_tokens: 2,
      cache_read_input_tokens: 0,
      cache_creation_input_tokens: 4,
    });
  });
});

describe("turn_usage", () => {
  const usage = {
    input_tokens: 10,
    output_tokens: 20,
    cache_read_input_tokens: 30,
    cache_creation_input_tokens: 40,
  } as Usage;

  it("formats turn_usage with cache fields and cost", () => {
    expect(
      formatEvent({
        type: "turn_usage",
        turn: 2,
        model: "claude-haiku-5-5",
        requestedModel: "claude-haiku-5-5",
        usage,
        costUsd: 0.000123,
        totalCostUsd: 0.000456,
        incomplete: false,
      }),
    ).toBe(
      "[turn 2 claude-haiku-5-5] in=10 cache_read=30 cache_write=40 out=20 $0.000123 (total $0.000456)",
    );
  });

  it("shows the requested and the actual model when they differ", () => {
    expect(
      formatEvent({
        type: "turn_usage",
        turn: 3,
        model: "claude-haiku-5-5-20261101",
        requestedModel: "claude-haiku-5-5",
        usage,
        costUsd: null,
        totalCostUsd: null,
        incomplete: false,
      }),
    ).toBe(
      "[turn 3 claude-haiku-5-5->claude-haiku-5-5-20261101] in=10 cache_read=30 cache_write=40 out=20 $? (total $?)",
    );
  });

  it("marks a turn whose stream failed as a lower bound", () => {
    const line = formatEvent({
      type: "turn_usage",
      turn: 1,
      model: "m",
      requestedModel: "m",
      usage,
      costUsd: null,
      totalCostUsd: null,
      incomplete: true,
    });
    expect(line).toContain("incomplete");
    expect(line).toContain("lower bound");
  });

  it("formats an unknown cost as $?", () => {
    expect(
      formatEvent({
        type: "turn_usage",
        turn: 1,
        model: "m",
        requestedModel: "m",
        usage,
        costUsd: null,
        totalCostUsd: null,
        incomplete: false,
      }),
    ).toBe("[turn 1 m] in=10 cache_read=30 cache_write=40 out=20 $? (total $?)");
  });
});

describe("formatSummary", () => {
  const u = (i: number, r: number, w: number, o = 0) => ({
    input_tokens: i,
    output_tokens: o,
    cache_read_input_tokens: r,
    cache_creation_input_tokens: w,
  });
  const result = (turns: number, totalCostUsd: number | null): AgentResult => ({
    stopReason: "end_turn",
    rawStopReason: "end_turn",
    messages: [],
    finalText: "",
    totalUsage: u(1100, 900, 950, 7),
    totalCostUsd,
    turns,
  });

  it("formats the summary with cache hit from turn 2", () => {
    const out = formatSummary(result(2, 0.001), [u(1000, 0, 900), u(100, 900, 50)]);
    expect(out).toBe(
      [
        "stop: end_turn | turns: 2 | cost: $0.001000",
        "tokens: in=1100 cache_read=900 cache_write=950 out=7 | cache hit from turn 2: 86%",
        "unpaired tool_use: 0",
      ].join("\n"),
    );
  });

  it("shows - for one turn and $? for unknown cost", () => {
    const out = formatSummary(result(1, null), [u(1000, 0, 900)]);
    expect(out).toContain("cost: $?");
    expect(out).toContain("cache hit from turn 2: -");
  });

  it("counts unpaired tool_use blocks", () => {
    const r = result(1, 0);
    r.messages = [
      { role: "assistant", content: [{ type: "tool_use", id: "a", name: "x", input: {} }] },
    ];
    expect(formatSummary(r, [u(1, 0, 0)])).toContain("unpaired tool_use: 1");
  });
});
