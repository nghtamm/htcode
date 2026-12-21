import type {
  MessagesRequest,
  MessagesResponse,
  ModelProvider,
  ModelStreamEvent,
} from "@htcode/providers";
import { describe, expect, it } from "vitest";
import { runAgent } from "../../src/agent/loop.js";
import { createThreadState } from "../../src/agent/thread-state.js";
import { findUnpairedToolUses } from "../../src/agent/tool-pairing.js";
import { ok, type Tool } from "../../src/tools/types.js";
import { fakeMessage, text, toolUse } from "./helpers.js";

const MARKER = { role: "user", content: "[The user interrupted this turn.]" };

type Step = MessagesResponse | "hang" | "fail";

function scripted(steps: Step[]) {
  const requests: MessagesRequest[] = [];
  const provider: ModelProvider = {
    async *stream(req, opts): AsyncGenerator<ModelStreamEvent> {
      requests.push(structuredClone(req));
      const step = steps[requests.length - 1];
      if (!step) throw new Error("script exhausted");
      if (step === "hang" || step === "fail") {
        yield { type: "message_start", model: "m", usage: fakeMessage([], "end_turn").usage };
        if (step === "fail") throw new Error("boom");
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

function writeTool(name: string, during?: () => void): Tool {
  return {
    readOnly: false,
    definition: { name, description: name, input_schema: { type: "object", properties: {} } },
    async execute() {
      during?.();
      return ok(`${name} done`);
    },
  };
}

function run(
  provider: ModelProvider,
  over: Partial<Parameters<typeof runAgent>[0]> = {},
  tools: Tool[] = [],
) {
  return runAgent({
    provider,
    tools,
    cwd: process.cwd(),
    prompt: "hi",
    model: "test-model",
    maxTokens: 1000,
    effort: "low",
    maxTurns: 10,
    ...over,
  });
}

const markers = (messages: { role: string; content: unknown }[]) =>
  messages.filter((m) => m.role === MARKER.role && m.content === MARKER.content);

describe("interrupt marker", () => {
  it("is the last message after an interrupt during the stream", async () => {
    const ac = new AbortController();
    const r = await run(scripted(["hang"]).provider, {
      signal: ac.signal,
      onEvent: (e) => {
        if (e.type === "text_delta") ac.abort();
      },
    });
    expect(r.stopReason).toBe("interrupted");
    expect(r.messages).toEqual([{ role: "user", content: "hi" }, MARKER]);
  });

  it("follows the tool results after an interrupt during a tool", async () => {
    const ac = new AbortController();
    const { provider } = scripted([
      fakeMessage([toolUse("a", "w1"), toolUse("b", "w2")], "tool_use"),
    ]);
    const r = await run(provider, { signal: ac.signal }, [
      writeTool("w1", () => ac.abort()),
      writeTool("w2"),
    ]);
    expect(r.messages).toHaveLength(4);
    expect(r.messages[2]!.content).toEqual([
      { type: "tool_result", tool_use_id: "a", content: "w1 done" },
      {
        type: "tool_result",
        tool_use_id: "b",
        is_error: true,
        content: "Not executed: interrupted by the user",
      },
    ]);
    expect(r.messages[3]).toEqual(MARKER);
    expect(markers(r.messages)).toHaveLength(1);
  });

  it("follows the tool results after an interrupt during an approval", async () => {
    const ac = new AbortController();
    const { provider } = scripted([fakeMessage([toolUse("a", "w1")], "tool_use")]);
    const r = await run(
      provider,
      {
        signal: ac.signal,
        requestApproval: () => {
          queueMicrotask(() => ac.abort());
          return new Promise(() => {}); // never answers
        },
      },
      [writeTool("w1")],
    );
    expect(r.stopReason).toBe("interrupted");
    expect(r.messages.at(-1)).toEqual(MARKER);
    expect(markers(r.messages)).toHaveLength(1);
    expect(findUnpairedToolUses(r.messages)).toEqual([]);
  });

  it("is added once when the interrupt comes after the last tool finished", async () => {
    const ac = new AbortController();
    const { provider, requests } = scripted([
      fakeMessage([toolUse("a", "w1")], "tool_use"),
      fakeMessage([text("never")], "end_turn"),
    ]);
    const r = await run(provider, { signal: ac.signal }, [writeTool("w1", () => ac.abort())]);
    expect(requests).toHaveLength(1);
    expect(r.messages.at(-1)).toEqual(MARKER);
    expect(markers(r.messages)).toHaveLength(1);
  });

  it("is sent with the next prompt on the same thread", async () => {
    const thread = createThreadState(process.cwd());
    const ac = new AbortController();
    await run(scripted(["hang"]).provider, {
      thread,
      signal: ac.signal,
      onEvent: (e) => {
        if (e.type === "text_delta") ac.abort();
      },
    });
    const second = scripted([fakeMessage([text("ok")], "end_turn")]);
    await run(second.provider, { thread, prompt: "two" });
    expect(second.requests[0]!.messages).toEqual([
      { role: "user", content: "hi" },
      MARKER,
      { role: "user", content: "two" },
    ]);
  });

  it("keeps the history valid over two interrupted turns, each in its last request", async () => {
    const thread = createThreadState(process.cwd());
    for (const [id, prompt] of [
      ["a", "one"],
      ["b", "two"],
    ] as const) {
      const ac = new AbortController();
      const { provider } = scripted([fakeMessage([toolUse(id, "w1")], "tool_use")]);
      const r = await run(provider, { thread, prompt, signal: ac.signal, maxTurns: 1 }, [
        writeTool("w1", () => ac.abort()),
      ]);
      expect(r.stopReason).toBe("interrupted");
    }
    expect(thread.messages.map((m) => m.role).join(" ")).toBe(
      "user assistant user user user assistant user user",
    );
    expect(thread.messages[3]).toEqual(MARKER);
    expect(thread.messages[7]).toEqual(MARKER);
    expect(findUnpairedToolUses(thread.messages)).toEqual([]);
  });

  it("is not added when the signal was aborted before the prompt", async () => {
    const thread = createThreadState(process.cwd());
    const r = await run(scripted([]).provider, { thread, signal: AbortSignal.abort() });
    expect(r.stopReason).toBe("interrupted");
    expect(r.messages).toEqual([]);
  });

  it("is not added when the stream fails", async () => {
    const thread = createThreadState(process.cwd());
    await expect(run(scripted(["fail"]).provider, { thread })).rejects.toThrow("boom");
    expect(thread.messages).toEqual([{ role: "user", content: "hi" }]);
  });
});

describe("end_turn with a tool_use in the response", () => {
  it("answers the tool_use so the next turn is paired", async () => {
    const thread = createThreadState(process.cwd());
    const first = scripted([fakeMessage([text("hm"), toolUse("a", "w1")], "end_turn")]);
    const r1 = await run(first.provider, { thread }, [writeTool("w1")]);
    expect(r1.stopReason).toBe("end_turn");
    expect(findUnpairedToolUses(r1.messages)).toEqual([]);
    const second = scripted([fakeMessage([text("ok")], "end_turn")]);
    await run(second.provider, { thread, prompt: "two" });
    expect(findUnpairedToolUses(second.requests[0]!.messages)).toEqual([]);
  });
});
