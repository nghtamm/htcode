import type { MessageParam } from "@htcode/providers";
import { describe, expect, it } from "vitest";
import { closeDanglingToolUses, findUnpairedToolUses } from "../../src/agent/tool-pairing.js";

function history(): MessageParam[] {
  return [
    { role: "user", content: "hi" },
    {
      role: "assistant",
      content: [
        { type: "text", text: "go" },
        { type: "tool_use", id: "a", name: "t", input: {} },
        { type: "tool_use", id: "b", name: "t", input: {} },
      ],
    },
  ];
}

describe("tool pairing", () => {
  it("finds tool_use ids without results", () => {
    const messages = history();
    messages.push({
      role: "user",
      content: [{ type: "tool_result", tool_use_id: "a", content: "ok" }],
    });
    expect(findUnpairedToolUses(messages)).toEqual(["b"]);
  });

  it("keeps tool_use order across messages and ignores results that come before the call", () => {
    const messages: MessageParam[] = [
      { role: "user", content: [{ type: "tool_result", tool_use_id: "c", content: "early" }] },
      ...history(),
      { role: "user", content: [{ type: "tool_result", tool_use_id: "a", content: "ok" }] },
      { role: "assistant", content: [{ type: "tool_use", id: "c", name: "t", input: {} }] },
    ];
    expect(findUnpairedToolUses(messages)).toEqual(["b", "c"]);
  });

  it("appends one user message closing every dangling tool_use", () => {
    const messages = history();
    closeDanglingToolUses(messages, "x");
    expect(messages).toHaveLength(3);
    expect(messages[2]).toEqual({
      role: "user",
      content: [
        { type: "tool_result", tool_use_id: "a", is_error: true, content: "Not executed: x" },
        { type: "tool_result", tool_use_id: "b", is_error: true, content: "Not executed: x" },
      ],
    });
    expect(findUnpairedToolUses(messages)).toEqual([]);
  });

  it("does not modify the assistant message", () => {
    const messages = history();
    const before = structuredClone(messages[1]);
    closeDanglingToolUses(messages, "x");
    expect(messages[1]).toEqual(before);
  });

  it("is a no-op when nothing dangles", () => {
    const messages: MessageParam[] = [
      { role: "user", content: "hi" },
      { role: "assistant", content: [{ type: "text", text: "done" }] },
    ];
    const before = structuredClone(messages);
    closeDanglingToolUses(messages, "x");
    expect(messages).toEqual(before);
  });
});
