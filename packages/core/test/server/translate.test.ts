import type { NotificationMethod, NotificationParams } from "@htcode/protocol";
import { describe, expect, it } from "vitest";
import type { AgentEvent } from "../../src/agent/loop.js";
import { createTranslator } from "../../src/server/translate.js";

type Out = { method: NotificationMethod; params: unknown };

function setup() {
  const out: Out[] = [];
  let n = 0;
  const t = createTranslator(
    { threadId: "thread_1", turnId: "turn_1" },
    () => `item_${++n}`,
    <M extends NotificationMethod>(method: M, params: NotificationParams[M]) =>
      out.push({ method, params }),
  );
  const feed = (...events: AgentEvent[]) => events.forEach((e) => t.onEvent(e));
  return { out, t, feed };
}

const base = { threadId: "thread_1", turnId: "turn_1" };

describe("createTranslator", () => {
  it("opens one agent_message per text block and completes it with the full text", () => {
    const { out, feed } = setup();
    feed(
      { type: "text_delta", index: 0, text: "Hel" },
      { type: "text_delta", index: 0, text: "lo" },
      { type: "assistant_text", index: 0, text: "Hello" },
    );
    expect(out).toEqual([
      {
        method: "item/started",
        params: {
          ...base,
          item: { id: "item_1", type: "agent_message", text: "", status: "in_progress" },
        },
      },
      { method: "item/delta", params: { ...base, itemId: "item_1", text: "Hel" } },
      { method: "item/delta", params: { ...base, itemId: "item_1", text: "lo" } },
      {
        method: "item/completed",
        params: {
          ...base,
          item: { id: "item_1", type: "agent_message", text: "Hello", status: "completed" },
        },
      },
    ]);
  });

  it("emits started then completed when no delta came first, and ignores an empty unopened block", () => {
    const { out, feed } = setup();
    feed(
      { type: "assistant_text", index: 0, text: "" },
      { type: "assistant_text", index: 1, text: "whole" },
    );
    expect(out.map((o) => o.method)).toEqual(["item/started", "item/completed"]);
    expect(out[1]!.params).toMatchObject({ item: { id: "item_1", text: "whole" } });
  });

  it("reuses block index 0 in a later request as a new item", () => {
    const { out, feed } = setup();
    feed(
      { type: "text_delta", index: 0, text: "a" },
      { type: "assistant_text", index: 0, text: "a" },
      { type: "text_delta", index: 0, text: "b" },
      { type: "assistant_text", index: 0, text: "b" },
    );
    const ids = out
      .filter((o) => o.method === "item/started")
      .map((o) => (o.params as any).item.id);
    expect(ids).toEqual(["item_1", "item_2"]);
  });

  it("maps a tool call to item/started and item/completed with output and status", () => {
    const { out, feed } = setup();
    feed(
      { type: "tool_call", id: "toolu_1", name: "bash", input: { command: "ls" } },
      {
        type: "tool_result",
        id: "toolu_1",
        name: "bash",
        content: "a.txt",
        isError: false,
        status: "completed",
      },
    );
    expect(out).toEqual([
      {
        method: "item/started",
        params: {
          ...base,
          item: {
            id: "toolu_1",
            type: "tool_call",
            tool: "bash",
            input: { command: "ls" },
            status: "in_progress",
            output: null,
          },
        },
      },
      {
        method: "item/completed",
        params: {
          ...base,
          item: {
            id: "toolu_1",
            type: "tool_call",
            tool: "bash",
            input: { command: "ls" },
            status: "completed",
            output: "a.txt",
          },
        },
      },
    ]);
  });

  it("maps turn_usage to usage/updated with the request number", () => {
    const { out, feed } = setup();
    feed({
      type: "turn_usage",
      turn: 2,
      model: "m",
      requestedModel: "m",
      usage: { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 3 } as never,
      costUsd: 0.01,
      totalCostUsd: 0.02,
      incomplete: false,
    });
    expect(out).toEqual([
      {
        method: "usage/updated",
        params: {
          ...base,
          request: 2,
          model: "m",
          inputTokens: 10,
          outputTokens: 5,
          cacheReadTokens: 3,
          cacheWriteTokens: 0,
          costUsd: 0.01,
          totalCostUsd: 0.02,
          incomplete: false,
        },
      },
    ]);
  });

  it("close() completes a half-streamed message with the text received so far", () => {
    const { out, t, feed } = setup();
    feed(
      { type: "text_delta", index: 0, text: "par" },
      { type: "text_delta", index: 0, text: "tial" },
      { type: "tool_call", id: "toolu_1", name: "bash", input: {} },
    );
    t.close("interrupted");
    t.close("interrupted"); // second call has nothing left to close
    const completed = out.filter((o) => o.method === "item/completed").map((o) => o.params);
    expect(completed).toEqual([
      {
        ...base,
        item: { id: "item_1", type: "agent_message", text: "partial", status: "interrupted" },
      },
      {
        ...base,
        item: {
          id: "toolu_1",
          type: "tool_call",
          tool: "bash",
          input: {},
          status: "interrupted",
          output: null,
        },
      },
    ]);
  });

  it("pairs every item/started with one item/completed for a scripted run with parallel tools", () => {
    const { out, t, feed } = setup();
    feed(
      { type: "text_delta", index: 0, text: "go" },
      { type: "assistant_text", index: 0, text: "go" },
      { type: "tool_call", id: "a", name: "read_file", input: {} },
      { type: "tool_call", id: "b", name: "read_file", input: {} },
      {
        type: "tool_result",
        id: "b",
        name: "read_file",
        content: "B",
        isError: false,
        status: "completed",
      },
      {
        type: "tool_result",
        id: "a",
        name: "read_file",
        content: "x",
        isError: true,
        status: "failed",
      },
      { type: "text_delta", index: 0, text: "done" },
    );
    t.close("failed");
    const idOf = (o: Out) => (o.params as any).item.id as string;
    const started = out.filter((o) => o.method === "item/started").map(idOf);
    const completed = out.filter((o) => o.method === "item/completed").map(idOf);
    expect(started.sort()).toEqual(completed.sort());
    expect(new Set(started).size).toBe(started.length);
    const last = out.filter((o) => o.method === "item/completed").at(-1)!.params as any;
    expect(last.item).toMatchObject({ text: "done", status: "failed" });
  });
});
