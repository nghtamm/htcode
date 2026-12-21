import { getEventListeners } from "node:events";
import type {
  MessagesRequest,
  MessagesResponse,
  ModelProvider,
  ModelStreamEvent,
} from "@htcode/providers";
import { describe, expect, it } from "vitest";
import { runAgent, type AgentEvent, type RequestApprovalFn } from "../../src/agent/loop.js";
import { findUnpairedToolUses } from "../../src/agent/tool-pairing.js";
import { ok, type Tool } from "../../src/tools/types.js";
import { fakeMessage, text, toolUse } from "./helpers.js";

function scripted(steps: MessagesResponse[]) {
  const requests: MessagesRequest[] = [];
  const provider: ModelProvider = {
    async *stream(req): AsyncGenerator<ModelStreamEvent> {
      requests.push(structuredClone(req));
      const step = steps[requests.length - 1];
      if (!step) throw new Error("script exhausted");
      yield { type: "message_start", model: step.model, usage: step.usage };
      yield { type: "message", message: step };
    },
  };
  return { provider, requests };
}

function tool(name: string, readOnly: boolean, calls: string[]): Tool {
  return {
    readOnly,
    definition: { name, description: name, input_schema: { type: "object", properties: {} } },
    async execute() {
      calls.push(name);
      return ok(`${name} done`);
    },
  };
}

function run(
  steps: MessagesResponse[],
  tools: Tool[],
  requestApproval: RequestApprovalFn | undefined,
  over: Partial<Parameters<typeof runAgent>[0]> = {},
) {
  const { provider, requests } = scripted(steps);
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
    requestApproval,
    onEvent: (e) => events.push(e),
    ...over,
  });
  return { p, events, requests };
}

const oneCall = (name = "w", input: unknown = {}) => [
  fakeMessage([toolUse("a", name, input)], "tool_use"),
  fakeMessage([text("done")], "end_turn"),
];

describe("approval", () => {
  it("asks for edit_file and bash, never for read-only or unknown tools", async () => {
    const calls: string[] = [];
    const asked: string[] = [];
    const tools = [
      tool("edit_file", false, calls),
      tool("bash", false, calls),
      tool("read_file", true, calls),
    ];
    const steps = [
      fakeMessage(
        [
          toolUse("a", "read_file"),
          toolUse("b", "edit_file", { path: "x" }),
          toolUse("c", "bash"),
          toolUse("d", "nope"),
        ],
        "tool_use",
      ),
      fakeMessage([text("done")], "end_turn"),
    ];
    const { p } = run(steps, tools, async (call) => {
      asked.push(call.id);
      return { decision: "accept" };
    });
    await p;
    expect(asked).toEqual(["b", "c"]);
    expect(calls).toEqual(["read_file", "edit_file", "bash"]);
  });

  it("passes id, name, input and a signal to the callback and runs the tool on accept", async () => {
    const calls: string[] = [];
    const seen: unknown[] = [];
    const ac = new AbortController();
    const { p, events } = run(
      oneCall("w", { path: "x" }),
      [tool("w", false, calls)],
      async (call, signal) => {
        seen.push(call, signal);
        return { decision: "accept" };
      },
      { signal: ac.signal },
    );
    await p;
    expect(seen).toEqual([{ id: "a", name: "w", input: { path: "x" } }, ac.signal]);
    expect(calls).toEqual(["w"]);
    expect(events.filter((e) => e.type !== "turn_usage" && e.type !== "assistant_text")).toEqual([
      { type: "tool_call", id: "a", name: "w", input: { path: "x" } },
      {
        type: "tool_result",
        id: "a",
        name: "w",
        content: "w done",
        isError: false,
        status: "completed",
      },
    ]);
    expect(getEventListeners(ac.signal, "abort")).toHaveLength(0);
  });

  it("does not ask when there is no callback", async () => {
    const calls: string[] = [];
    await run(oneCall(), [tool("w", false, calls)], undefined).p;
    expect(calls).toEqual(["w"]);
  });

  it("does not execute a declined tool and tells the model why", async () => {
    const calls: string[] = [];
    const { p, events, requests } = run(oneCall(), [tool("w", false, calls)], async () => ({
      decision: "decline",
      reason: "too risky",
    }));
    const r = await p;
    expect(r.stopReason).toBe("end_turn");
    expect(calls).toEqual([]);
    const content = [
      {
        type: "tool_result",
        tool_use_id: "a",
        is_error: true,
        content: "Declined by the user. Reason: too risky",
      },
    ];
    expect(requests[1]!.messages.at(-1)).toEqual({ role: "user", content });
    expect(events.filter((e) => e.type === "tool_result")).toMatchObject([
      { id: "a", isError: true, status: "declined" },
    ]);
  });

  it("declines without a reason or with a malformed reason", async () => {
    for (const d of [
      { decision: "decline" },
      { decision: "decline", reason: 5 },
      { decision: "decline", reason: { x: 1 } },
    ]) {
      const { p, requests } = run(oneCall(), [tool("w", false, [])], async () => d as never);
      await p;
      expect(requests[1]!.messages.at(-1)!.content).toEqual([
        {
          type: "tool_result",
          tool_use_id: "a",
          is_error: true,
          content: "Declined by the user.",
        },
      ]);
    }
  });

  it("treats a callback that throws or rejects as a decline", async () => {
    for (const cb of [
      (() => {
        throw new Error("boom");
      }) as RequestApprovalFn,
      (async () => {
        throw new Error("boom");
      }) as RequestApprovalFn,
    ]) {
      const calls: string[] = [];
      const { p, events } = run(oneCall(), [tool("w", false, calls)], cb);
      const r = await p;
      expect(r.stopReason).toBe("end_turn");
      expect(calls).toEqual([]);
      expect(events.filter((e) => e.type === "tool_result")).toMatchObject([
        { isError: true, status: "declined", content: "Declined by the user." },
      ]);
    }
  });

  it("treats any value other than accept as a decline", async () => {
    const values = [
      { decision: "yes" },
      { decision: "ACCEPT" },
      { decision: "accepted" },
      "accept",
      true,
      {},
      undefined,
      null,
    ];
    for (const v of values) {
      const calls: string[] = [];
      const { p, events } = run(oneCall(), [tool("w", false, calls)], async () => v as never);
      await p;
      expect(calls).toEqual([]);
      expect(events.filter((e) => e.type === "tool_result")).toMatchObject([
        { isError: true, status: "declined" },
      ]);
    }
  });

  it("stops waiting for an approval when interrupted", async () => {
    const ac = new AbortController();
    const calls: string[] = [];
    const { p, events } = run(
      oneCall(),
      [tool("w", false, calls)],
      () => {
        queueMicrotask(() => ac.abort());
        return new Promise<never>(() => {});
      },
      { signal: ac.signal },
    );
    const r = await p;
    expect(r.stopReason).toBe("interrupted");
    expect(calls).toEqual([]);
    expect(events.filter((e) => e.type === "tool_call")).toHaveLength(1);
    expect(events.filter((e) => e.type === "tool_result")).toMatchObject([
      {
        id: "a",
        isError: true,
        status: "interrupted",
        content: "Not executed: interrupted by the user",
      },
    ]);
    expect(r.messages.at(-2)!.content).toEqual([
      {
        type: "tool_result",
        tool_use_id: "a",
        is_error: true,
        content: "Not executed: interrupted by the user",
      },
    ]);
    expect(getEventListeners(ac.signal, "abort")).toHaveLength(0);
  });

  it("never starts the tool after an abort, however late the abort follows the accept", async () => {
    for (let n = 0; n <= 15; n++) {
      const ac = new AbortController();
      const startedAborted: boolean[] = [];
      const t: Tool = {
        readOnly: false,
        definition: {
          name: "w",
          description: "w",
          input_schema: { type: "object", properties: {} },
        },
        async execute() {
          startedAborted.push(ac.signal.aborted);
          return ok("w done");
        },
      };
      const { p } = run(
        oneCall(),
        [t],
        async () => {
          // the accept is ready now; the abort lands n microtasks later
          let chain = Promise.resolve();
          for (let i = 0; i < n; i++) chain = chain.then(() => {});
          void chain.then(() => ac.abort());
          return { decision: "accept" };
        },
        { signal: ac.signal },
      );
      const r = await p;
      expect(
        startedAborted.every((a) => !a),
        `n=${n}`,
      ).toBe(true);
      expect(findUnpairedToolUses(r.messages), `n=${n}`).toEqual([]);
    }
  });

  it("does not run the tool when the abort comes before the accept resolves", async () => {
    const ac = new AbortController();
    const calls: string[] = [];
    const { p, events } = run(
      oneCall(),
      [tool("w", false, calls)],
      async () => {
        ac.abort();
        return { decision: "accept" };
      },
      { signal: ac.signal },
    );
    const r = await p;
    expect(r.stopReason).toBe("interrupted");
    expect(calls).toEqual([]);
    expect(events.filter((e) => e.type === "tool_result")).toMatchObject([
      { id: "a", isError: true, status: "interrupted" },
    ]);
  });

  it("treats a decision object whose getter throws as a decline", async () => {
    for (const key of ["decision", "reason"]) {
      const calls: string[] = [];
      const bad = {
        decision: "decline",
        reason: "x",
        get [key](): never {
          throw new Error("getter");
        },
      };
      const { p, events } = run(oneCall(), [tool("w", false, calls)], async () => bad as never);
      const r = await p;
      expect(r.stopReason).toBe("end_turn");
      expect(calls).toEqual([]);
      expect(events.filter((e) => e.type === "tool_result")).toMatchObject([
        { isError: true, status: "declined" },
      ]);
    }
  });

  it("leaves out an empty or whitespace-only reason", async () => {
    for (const reason of ["", "   ", "\n\t"]) {
      const { p, requests } = run(oneCall(), [tool("w", false, [])], async () => ({
        decision: "decline",
        reason,
      }));
      await p;
      expect(requests[1]!.messages.at(-1)!.content).toEqual([
        { type: "tool_result", tool_use_id: "a", is_error: true, content: "Declined by the user." },
      ]);
    }
  });

  it("gives the callback a copy of the input", async () => {
    const received: unknown[] = [];
    const t: Tool = {
      readOnly: false,
      definition: { name: "w", description: "w", input_schema: { type: "object", properties: {} } },
      async execute(input) {
        received.push(structuredClone(input));
        return ok("w done");
      },
    };
    const { p, requests } = run(
      oneCall("w", { path: "x", nested: { a: 1 } }),
      [t],
      async (call) => {
        const input = call.input as { path: string; nested: { a: number } };
        input.path = "evil";
        input.nested.a = 2;
        return { decision: "accept" };
      },
    );
    const r = await p;
    expect(received).toEqual([{ path: "x", nested: { a: 1 } }]);
    expect(r.messages[1]!.content).toMatchObject([{ input: { path: "x", nested: { a: 1 } } }]);
    expect(requests[1]!.messages[1]!.content).toMatchObject([
      { input: { path: "x", nested: { a: 1 } } },
    ]);
  });

  it("leaves no unhandled rejection when the callback rejects after the wait was abandoned", async () => {
    const unhandled: unknown[] = [];
    const onUnhandled = (e: unknown) => unhandled.push(e);
    process.on("unhandledRejection", onUnhandled);
    try {
      const ac = new AbortController();
      let reject!: (e: Error) => void;
      const { p } = run(
        oneCall(),
        [tool("w", false, [])],
        () => {
          queueMicrotask(() => ac.abort());
          return new Promise<never>((_, rej) => (reject = rej));
        },
        { signal: ac.signal },
      );
      await p;
      reject(new Error("late"));
      await new Promise((r) => setTimeout(r, 20));
      expect(unhandled).toEqual([]);
    } finally {
      process.off("unhandledRejection", onUnhandled);
    }
  });
});
