import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { MessagesRequest, MessagesResponse } from "@htcode/providers";
import { describe, expect, it, vi } from "vitest";
import { runAgent, type AgentEvent, type RunAgentOptions } from "../../src/agent/loop.js";
import { createThreadState, type ThreadState } from "../../src/agent/thread-state.js";
import { defaultTools } from "../../src/tools/registry.js";
import { fakeMessage, providerFrom, text, toolUse } from "./helpers.js";

function script(responses: (MessagesResponse | Error)[]) {
  const requests: MessagesRequest[] = [];
  const provider = providerFrom(async (req) => {
    requests.push(structuredClone(req));
    const next = responses[requests.length - 1];
    if (!next) throw new Error("script exhausted");
    if (next instanceof Error) throw next;
    return next;
  });
  return { provider, requests };
}

function turn(
  provider: ReturnType<typeof script>["provider"],
  prompt: string,
  thread: ThreadState,
  over: Partial<RunAgentOptions> = {},
) {
  return runAgent({
    provider,
    tools: defaultTools(),
    cwd: thread.cwd,
    thread,
    prompt,
    model: "claude-haiku-5-5",
    maxTokens: 1000,
    effort: "low",
    maxTurns: 10,
    ...over,
  });
}

function tmp(): string {
  return realpathSync(mkdtempSync(join(tmpdir(), "htcode-thread-")));
}

describe("thread state", () => {
  it("sends the first turn's history unchanged as a prefix of the second turn", async () => {
    const thread = createThreadState(tmp());
    const { provider, requests } = script([
      fakeMessage([text("one")], "end_turn"),
      fakeMessage([text("two")], "end_turn"),
    ]);
    await turn(provider, "first", thread);
    await turn(provider, "second", thread);
    expect(requests).toHaveLength(2);
    const first = requests[0]!;
    const second = requests[1]!;
    expect(second.system).toBe(first.system);
    expect(second.messages.slice(0, 2)).toEqual([
      ...first.messages,
      { role: "assistant", content: [text("one")] },
    ]);
    expect(second.messages).toHaveLength(3);
    expect(thread.messages).toHaveLength(4);
  });

  it("remembers files read in an earlier turn", async () => {
    const cwd = tmp();
    mkdirSync(join(cwd, "src"));
    writeFileSync(join(cwd, "src", "a.txt"), "hello");
    const thread = createThreadState(cwd);
    const { provider } = script([
      fakeMessage([toolUse("t1", "read_file", { path: "src/a.txt" })], "tool_use"),
      fakeMessage([text("read")], "end_turn"),
      fakeMessage(
        [toolUse("t2", "edit_file", { path: "src/a.txt", old_string: "hello", new_string: "bye" })],
        "tool_use",
      ),
      fakeMessage([text("edited")], "end_turn"),
    ]);
    await turn(provider, "read it", thread);
    await turn(provider, "edit it", thread);
    expect(readFileSync(join(cwd, "src", "a.txt"), "utf8")).toBe("bye");
  });

  it("adds usage and cost across turns", async () => {
    const thread = createThreadState(tmp());
    const { provider } = script([
      fakeMessage([text("a")], "end_turn", { input_tokens: 100, output_tokens: 10 }),
      fakeMessage([text("b")], "end_turn", { input_tokens: 200, output_tokens: 20 }),
    ]);
    const r1 = await turn(provider, "one", thread);
    const r2 = await turn(provider, "two", thread);
    expect(r1.totalUsage.input_tokens).toBe(100);
    expect(r2.turns).toBe(1);
    expect(r2.totalUsage.input_tokens).toBe(300);
    expect(r2.totalUsage.output_tokens).toBe(30);
    expect(thread.totalUsage.input_tokens).toBe(300);
    expect(r1.totalCostUsd).not.toBeNull();
    expect(r2.totalCostUsd).toBeGreaterThan(r1.totalCostUsd!);
    expect(thread.totalCostUsd).toBe(r2.totalCostUsd);
  });

  it("returns max_cost without a request when the cap is already used up", async () => {
    const thread = createThreadState(tmp());
    const { provider, requests } = script([fakeMessage([text("a")], "end_turn")]);
    await turn(provider, "one", thread);
    const before = thread.messages.length;
    const r = await turn(provider, "two", thread, { maxCostUsd: 1e-9 });
    expect(r.stopReason).toBe("max_cost");
    expect(r.turns).toBe(0);
    expect(requests).toHaveLength(1);
    expect(thread.messages).toHaveLength(before);
  });

  it("keeps the thread usable after a failed stream", async () => {
    const thread = createThreadState(tmp());
    const { provider, requests } = script([
      new Error("boom"),
      fakeMessage([text("ok")], "end_turn"),
    ]);
    const onEvent = vi.fn();
    await expect(turn(provider, "first", thread, { onEvent })).rejects.toThrow("boom");
    expect(thread.messages.map((m) => m.role)).toEqual(["user"]);
    await turn(provider, "second", thread);
    expect(requests[1]!.messages).toEqual([
      { role: "user", content: "first" },
      { role: "user", content: "second" },
    ]);
  });

  it("does not leave an assistant message after a stream that failed after text deltas", async () => {
    const thread = createThreadState(tmp());
    const provider = {
      async *stream() {
        const m = fakeMessage([text("part")], "end_turn");
        yield { type: "message_start" as const, model: m.model, usage: m.usage };
        yield { type: "text_delta" as const, index: 0, text: "par" };
        throw new Error("cut");
      },
    };
    const deltas: string[] = [];
    await expect(
      turn(provider, "first", thread, {
        onEvent: (e: AgentEvent) => {
          if (e.type === "text_delta") deltas.push(e.text);
        },
      }),
    ).rejects.toThrow("cut");
    expect(deltas).toEqual(["par"]);
    expect(thread.messages.some((m) => m.role === "assistant")).toBe(false);
    const ok = script([fakeMessage([text("ok")], "end_turn")]);
    const r = await turn(ok.provider, "second", thread);
    expect(r.stopReason).toBe("end_turn");
    expect(ok.requests[0]!.messages).toEqual([
      { role: "user", content: "first" },
      { role: "user", content: "second" },
    ]);
  });

  it("does not append an assistant message with empty content", async () => {
    const thread = createThreadState(tmp());
    const { provider } = script([fakeMessage([], "refusal")]);
    const r = await turn(provider, "hi", thread);
    expect(r.stopReason).toBe("refusal");
    expect(thread.messages).toEqual([{ role: "user", content: "hi" }]);
  });
});
