import type { ModelProvider } from "@htcode/providers";
import { execSync } from "node:child_process";
import { afterEach, describe, expect, it, vi } from "vitest";
import { bashTool } from "../../src/tools/bash.js";
import { createServer } from "../../src/server/server.js";
import type { Tool } from "../../src/tools/types.js";
import { fakeMessage, text, toolUse } from "../agent/helpers.js";
import {
  hangingStep,
  labelOf,
  scriptedProvider,
  writeTool,
  type Msg,
  type Step,
} from "./helpers.js";

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function harness(provider: ModelProvider, tools: Tool[] = [], write?: (line: string) => void) {
  const lines: Msg[] = [];
  const server = createServer({
    provider,
    tools,
    write: (line) => {
      write?.(line);
      lines.push(JSON.parse(line));
    },
  });
  let n = 0;
  const call = (method: string, params: unknown): number => {
    const id = ++n;
    server.handleLine(JSON.stringify({ id, method, params }));
    return id;
  };
  const respond = (id: unknown, rest: object) => server.handleLine(JSON.stringify({ id, ...rest }));
  const find = (method: string) => lines.find((l) => l.method === method);
  const waitFor = (method: string, count = 1) =>
    vi.waitFor(() =>
      expect(lines.filter((l) => l.method === method).length).toBeGreaterThanOrEqual(count),
    );
  const resultOf = (id: number) => lines.find((l) => l.id === id);
  const startThread = async (params: object = {}): Promise<string> => {
    const id = call("thread/start", { cwd: process.cwd(), ...params });
    return resultOf(id)!.result.threadId;
  };
  const completions = () =>
    lines.filter((l) => l.method === "turn/completed").map((l) => l.params.turn);
  return { server, lines, call, respond, find, waitFor, resultOf, startThread, completions };
}

const endTurn = (t: string) => fakeMessage([text(t)], "end_turn");
const toolStep = () => fakeMessage([toolUse("toolu_1", "write_thing", { path: "a" })], "tool_use");

describe("createServer", () => {
  it("runs thread/start, turn/start and ends with turn/completed", async () => {
    const h = harness(scriptedProvider([endTurn("hi")]));
    const threadId = await h.startThread();
    const turn = h.call("turn/start", { threadId, text: "hello" });
    await h.waitFor("turn/completed");
    expect(h.lines.map(labelOf)).toEqual([
      "response",
      "thread/started",
      "response",
      "turn/started",
      "item/started",
      "item/completed",
      "item/started",
      "item/delta",
      "usage/updated",
      "item/completed",
      "turn/completed",
    ]);
    expect(h.find("thread/started")!.params).toMatchObject({
      threadId,
      protocolVersion: 1,
      model: "claude-haiku-5-5",
    });
    const user = h.lines.filter((l) => l.method === "item/completed")[0]!.params.item;
    expect(user).toEqual({ id: "item_1", type: "user_message", text: "hello" });
    expect(h.completions()).toEqual([
      {
        id: h.resultOf(turn)!.result.turnId,
        status: "completed",
        stopReason: "end_turn",
        error: null,
      },
    ]);
  });

  it("answers turn/start before turn/started", async () => {
    const h = harness(scriptedProvider([endTurn("hi")]));
    const threadId = await h.startThread();
    const turn = h.call("turn/start", { threadId, text: "hello" });
    const at = h.lines.findIndex((l) => l.id === turn);
    expect(at).toBeGreaterThan(-1);
    expect(h.lines[at + 1]!.method).toBe("turn/started");
    expect(h.lines[at]!.result.turnId).toBe(h.lines[at + 1]!.params.turnId);
    await h.waitFor("turn/completed");
  });

  it("waits for the approval and runs the tool only after accept", async () => {
    const tool = writeTool();
    const h = harness(scriptedProvider([toolStep(), endTurn("done")]), [tool]);
    const threadId = await h.startThread();
    h.call("turn/start", { threadId, text: "write" });
    await h.waitFor("item/requestApproval");
    const req = h.find("item/requestApproval")!;
    expect(req).toMatchObject({
      id: "approval_1",
      params: { threadId, itemId: "toolu_1", tool: "write_thing", input: { path: "a" } },
    });
    const labels = h.lines.map(labelOf);
    const started = h.lines.findIndex(
      (l) => l.method === "item/started" && l.params.item.id === "toolu_1",
    );
    expect(started).toBeGreaterThan(-1);
    expect(started).toBeLessThan(labels.indexOf("item/requestApproval"));
    expect(tool.execute).not.toHaveBeenCalled();
    h.respond("approval_1", { result: { decision: "accept" } });
    await h.waitFor("turn/completed");
    expect(tool.execute).toHaveBeenCalledTimes(1);
    const done = h.lines.findIndex(
      (l) => l.method === "item/completed" && l.params.item.id === "toolu_1",
    );
    expect(done).toBeGreaterThan(labels.indexOf("item/requestApproval"));
    expect(h.lines[done]!.params.item).toMatchObject({ status: "completed", output: "wrote" });
    expect(h.completions()[0]).toMatchObject({ status: "completed", stopReason: "end_turn" });
  });

  it.each([
    ["decline", { result: { decision: "decline", reason: "no" } }],
    ["error response", { error: { code: -1, message: "x" } }],
    ["unknown decision", { result: { decision: "yes please" } }],
    ["non-object result", { result: "accept" }],
    ["null result", { result: null }],
  ])("does not run the tool on %s", async (_name, answer) => {
    const tool = writeTool();
    const h = harness(scriptedProvider([toolStep(), endTurn("done")]), [tool]);
    const threadId = await h.startThread();
    h.call("turn/start", { threadId, text: "write" });
    await h.waitFor("item/requestApproval");
    h.respond("approval_1", answer);
    await h.waitFor("turn/completed");
    expect(tool.execute).not.toHaveBeenCalled();
    const item = h.lines.find(
      (l) => l.method === "item/completed" && l.params.item.id === "toolu_1",
    )!.params.item;
    expect(item.status).toBe("declined");
  });

  it("never asks when approvalPolicy is never", async () => {
    const tool = writeTool();
    const h = harness(scriptedProvider([toolStep(), endTurn("done")]), [tool]);
    const threadId = await h.startThread({ approvalPolicy: "never" });
    h.call("turn/start", { threadId, text: "write" });
    await h.waitFor("turn/completed");
    expect(h.find("item/requestApproval")).toBeUndefined();
    expect(tool.execute).toHaveBeenCalledTimes(1);
  });

  it("interrupts a running turn and then accepts a new one", async () => {
    const h = harness(scriptedProvider([hangingStep("part"), endTurn("again")]));
    const threadId = await h.startThread();
    h.call("turn/start", { threadId, text: "one" });
    await h.waitFor("item/delta");
    const int = h.call("turn/interrupt", { threadId });
    expect(h.resultOf(int)!.result).toEqual({});
    await h.waitFor("turn/completed");
    expect(h.completions()[0]).toMatchObject({
      status: "interrupted",
      stopReason: null,
      error: null,
    });
    // the half-streamed message is closed before the turn ends
    const labels = h.lines.map(labelOf);
    const partial = h.lines.find(
      (l) => l.method === "item/completed" && l.params.item.type === "agent_message",
    )!;
    expect(partial.params.item).toMatchObject({ text: "part", status: "interrupted" });
    expect(h.lines.indexOf(partial)).toBeLessThan(labels.indexOf("turn/completed"));
    h.call("turn/start", { threadId, text: "two" });
    await h.waitFor("turn/completed", 2);
    expect(h.completions()[1]).toMatchObject({ status: "completed", stopReason: "end_turn" });
  });

  it("ignores an approval answer that arrives after an interrupt", async () => {
    const tool = writeTool();
    const h = harness(scriptedProvider([toolStep()]), [tool]);
    const threadId = await h.startThread();
    h.call("turn/start", { threadId, text: "write" });
    await h.waitFor("item/requestApproval");
    h.call("turn/interrupt", { threadId });
    await h.waitFor("turn/completed");
    const before = h.lines.length;
    h.respond("approval_1", { result: { decision: "accept" } });
    await new Promise((r) => setTimeout(r, 20));
    expect(h.lines.length).toBe(before);
    expect(tool.execute).not.toHaveBeenCalled();
    expect(h.completions()[0]).toMatchObject({ status: "interrupted" });
    const item = h.lines.find(
      (l) => l.method === "item/completed" && l.params.item.id === "toolu_1",
    )!.params.item;
    expect(item.status).toBe("interrupted");
  });

  it("reports a failed stream as turn/completed failed and stays usable", async () => {
    const boom: Step = async function* () {
      throw new Error("boom");
    };
    const h = harness(scriptedProvider([boom, endTurn("ok")]));
    const threadId = await h.startThread();
    h.call("turn/start", { threadId, text: "one" });
    await h.waitFor("turn/completed");
    expect(h.completions()[0]).toMatchObject({
      status: "failed",
      stopReason: null,
      error: { kind: "other", message: "boom" },
    });
    h.call("turn/start", { threadId, text: "two" });
    await h.waitFor("turn/completed", 2);
    expect(h.completions()[1]).toMatchObject({ status: "completed" });
  });

  it("rejects a second turn/start while one runs", async () => {
    const h = harness(scriptedProvider([hangingStep()]));
    const threadId = await h.startThread();
    h.call("turn/start", { threadId, text: "one" });
    const second = h.call("turn/start", { threadId, text: "two" });
    expect(h.resultOf(second)!.error!.code).toBe(-32000);
    h.call("turn/interrupt", { threadId });
    await h.waitFor("turn/completed");
  });

  it("answers the refusals with the right codes", async () => {
    const h = harness(scriptedProvider([]));
    const threadId = await h.startThread();
    const code = (id: number) => h.resultOf(id)!.error!.code;
    expect(code(h.call("turn/start", { threadId: "nope", text: "x" }))).toBe(-32602);
    expect(code(h.call("turn/interrupt", { threadId: "nope" }))).toBe(-32602);
    expect(code(h.call("turn/interrupt", { threadId }))).toBe(-32000);
    expect(code(h.call("thread/start", { cwd: "/definitely/not/here" }))).toBe(-32602);
    expect(code(h.call("thread/start", { cwd: "/tmp/bad\u0000dir" }))).toBe(-32602);
    expect(code(h.call("thread/start", { cwd: process.cwd(), model: "no-price" }))).toBe(-32602);
  });

  it("runs two threads at the same time without mixing ids", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const answer: Step = async function* (req) {
      await gate;
      const last = req.messages.at(-1)!.content as string;
      const message = endTurn(`answer to ${last}`);
      yield { type: "message_start", model: message.model, usage: message.usage };
      yield { type: "text_delta", index: 0, text: `answer to ${last}` };
      yield { type: "message", message };
    };
    const h = harness(scriptedProvider([answer, answer]));
    const a = await h.startThread();
    const b = await h.startThread();
    expect(a).not.toBe(b);
    const ta = h.resultOf(h.call("turn/start", { threadId: a, text: "A" }))!.result.turnId;
    const tb = h.resultOf(h.call("turn/start", { threadId: b, text: "B" }))!.result.turnId;
    expect(ta).not.toBe(tb);
    release();
    await h.waitFor("turn/completed", 2);
    const events = h.lines.filter(
      (l) => l.params?.threadId !== undefined && l.method !== "thread/started",
    );
    for (const [threadId, turnId, want] of [
      [a, ta, "answer to A"],
      [b, tb, "answer to B"],
    ] as const) {
      const mine = events.filter((l) => l.params.threadId === threadId);
      expect(mine.every((l) => (l.params.turnId ?? l.params.turn.id) === turnId)).toBe(true);
      const text = mine.find(
        (l) => l.method === "item/completed" && l.params.item.type === "agent_message",
      )!.params.item.text;
      expect(text).toBe(want);
      const ids = mine.filter((l) => l.method === "item/started").map((l) => l.params.item.id);
      expect(ids).toEqual(["item_1", "item_2"]);
    }
  });

  it("emits the user message and stops with max_cost when the cap is already used up", async () => {
    const provider = scriptedProvider([endTurn("one")]);
    const h = harness(provider);
    const threadId = await h.startThread({ maxCostUsd: 1e-9 });
    h.call("turn/start", { threadId, text: "one" });
    await h.waitFor("turn/completed");
    h.call("turn/start", { threadId, text: "two" });
    await h.waitFor("turn/completed", 2);
    expect(provider.requests).toHaveLength(1);
    expect(h.completions()[1]).toMatchObject({ status: "completed", stopReason: "max_cost" });
    const second = h.lines.slice(h.lines.map(labelOf).lastIndexOf("turn/started"));
    expect(second.map(labelOf)).toEqual([
      "turn/started",
      "item/started",
      "item/completed",
      "turn/completed",
    ]);
  });

  it("maps the request cap to max_requests", async () => {
    const tool = { ...writeTool(), readOnly: true };
    const h = harness(scriptedProvider([toolStep(), endTurn("never reached")]), [tool]);
    const threadId = await h.startThread({ maxRequestsPerTurn: 1 });
    h.call("turn/start", { threadId, text: "go" });
    await h.waitFor("turn/completed");
    expect(h.completions()[0]).toMatchObject({ status: "completed", stopReason: "max_requests" });
  });

  it("answers a bad line and keeps serving the next valid one", async () => {
    const h = harness(scriptedProvider([]));
    h.server.handleLine("{not json");
    h.server.handleLine(JSON.stringify({ id: 7, method: "nope", params: {} }));
    const id = h.call("thread/start", { cwd: process.cwd() });
    expect(h.lines[0]).toMatchObject({ id: null, error: { code: -32700 } });
    expect(h.lines[1]).toMatchObject({ id: 7, error: { code: -32601 } });
    expect(h.resultOf(id)!.result.threadId).toBeTruthy();
  });

  it("reports a failing write on stderr and finishes the turn", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const h = harness(scriptedProvider([endTurn("hi")]), [], (line) => {
      if (line.includes('"item/delta"')) throw new Error("write broke");
    });
    const threadId = await h.startThread();
    h.call("turn/start", { threadId, text: "hello" });
    await h.waitFor("turn/completed");
    expect(err).toHaveBeenCalled();
    expect(String(err.mock.calls[0]![0])).toContain("write broke");
  });

  it("shutdown during a pending approval does not run the tool", async () => {
    const tool = writeTool();
    const h = harness(scriptedProvider([toolStep()]), [tool]);
    const threadId = await h.startThread();
    h.call("turn/start", { threadId, text: "write" });
    await h.waitFor("item/requestApproval");
    await h.server.shutdown();
    expect(tool.execute).not.toHaveBeenCalled();
    expect(h.completions()[0]).toMatchObject({ status: "interrupted" });
    const count = h.lines.length;
    h.respond("approval_1", { result: { decision: "accept" } });
    h.call("thread/start", { cwd: process.cwd() });
    await new Promise((r) => setTimeout(r, 20));
    expect(h.lines.length).toBe(count);
    expect(tool.execute).not.toHaveBeenCalled();
    await h.server.shutdown(); // runs once, a second call is harmless
  });

  it("gives up waiting for a turn that ignores the abort after 2 s", async () => {
    vi.useFakeTimers();
    const stuck: Step = async function* () {
      yield {
        type: "message_start",
        model: "m",
        usage: { input_tokens: 1, output_tokens: 0 } as never,
      };
      await new Promise<void>(() => {}); // never settles, ignores the abort
    };
    const h = harness(scriptedProvider([stuck]));
    const threadId = await h.startThread();
    h.call("turn/start", { threadId, text: "x" });
    let done = false;
    void h.server.shutdown().then(() => (done = true));
    await vi.advanceTimersByTimeAsync(1900);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(200);
    expect(done).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("kills running bash commands on shutdown through the abort", async () => {
    const marker = "sleep 47.123";
    const alive = (): boolean => {
      try {
        execSync(`pgrep -f "[s]leep 47.123"`, { stdio: "ignore" });
        return true;
      } catch {
        return false;
      }
    };
    try {
      const h = harness(
        scriptedProvider([
          fakeMessage([toolUse("toolu_b", "bash", { command: marker })], "tool_use"),
        ]),
        [bashTool],
      );
      const threadId = await h.startThread({ approvalPolicy: "never" });
      h.call("turn/start", { threadId, text: "run" });
      await vi.waitFor(() => expect(alive()).toBe(true));
      await h.server.shutdown();
      await vi.waitFor(() => expect(alive()).toBe(false), { timeout: 5000 });
    } finally {
      try {
        execSync(`pkill -9 -f "[s]leep 47.123"`, { stdio: "ignore" });
      } catch {
        // nothing to kill
      }
    }
  });

  it("kills a bash command that ignores the abort, after the 2 s wait", async () => {
    const alive = (): boolean => {
      try {
        execSync(`pgrep -f "[s]leep 48.456"`, { stdio: "ignore" });
        return true;
      } catch {
        return false;
      }
    };
    // Runs bash without the signal, so only killAllBashGroups() in shutdown can stop it.
    const deaf: Tool = {
      readOnly: true,
      definition: {
        name: "deaf_bash",
        description: "bash that ignores the abort",
        input_schema: { type: "object", properties: {} },
      },
      execute: (input, ctx) => bashTool.execute(input, { cwd: ctx.cwd, readFiles: ctx.readFiles }),
    };
    try {
      const h = harness(
        scriptedProvider([
          fakeMessage([toolUse("toolu_d", "deaf_bash", { command: "sleep 48.456" })], "tool_use"),
        ]),
        [deaf],
      );
      const threadId = await h.startThread({ approvalPolicy: "never" });
      h.call("turn/start", { threadId, text: "run" });
      await vi.waitFor(() => expect(alive()).toBe(true));
      await h.server.shutdown();
      await vi.waitFor(() => expect(alive()).toBe(false), { timeout: 5000 });
    } finally {
      try {
        execSync(`pkill -9 -f "[s]leep 48.456"`, { stdio: "ignore" });
      } catch {
        // nothing to kill
      }
    }
  }, 15000);
});
