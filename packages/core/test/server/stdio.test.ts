import { PassThrough, Writable } from "node:stream";
import { afterEach, describe, expect, it, vi } from "vitest";
import { runStdioServer } from "../../src/server/stdio.js";
import { fakeMessage, text } from "../agent/helpers.js";
import { hangingStep, scriptedProvider } from "./helpers.js";

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const frame = (msg: object): string => JSON.stringify(msg) + "\n";
const startThread = (id: number): string =>
  frame({ id, method: "thread/start", params: { cwd: process.cwd() } });

function setup(steps = [fakeMessage([text("hi")], "end_turn")]) {
  const stdin = new PassThrough();
  const stdout = new PassThrough();
  let out = "";
  stdout.on("data", (c: Buffer) => (out += c.toString("utf8")));
  const done = runStdioServer({ provider: scriptedProvider(steps), stdin, stdout });
  const lines = () => out.split("\n").filter(Boolean);
  return { stdin, stdout, done, lines, msgs: () => lines().map((l) => JSON.parse(l)) };
}

describe("runStdioServer", () => {
  it("handles a command split over two chunks in the middle of an emoji", async () => {
    const s = setup();
    s.stdin.write(startThread(1));
    await vi.waitFor(() => expect(s.lines().length).toBeGreaterThan(0));
    const threadId = s.msgs()[0].result.threadId;
    const turn = Buffer.from(
      frame({ id: 2, method: "turn/start", params: { threadId, text: "a 😀 b" } }),
    );
    const cut = turn.indexOf(0xf0) + 2; // inside the 4-byte sequence
    s.stdin.write(turn.subarray(0, cut));
    await new Promise((r) => setTimeout(r, 10));
    s.stdin.write(turn.subarray(cut));
    await vi.waitFor(() => expect(s.msgs().some((m) => m.method === "turn/completed")).toBe(true));
    s.stdin.end();
    await s.done;
    const user = s.msgs().find((m) => m.method === "item/completed")!.params.item;
    expect(user).toEqual({ id: "item_1", type: "user_message", text: "a 😀 b" });
  });

  it("resolves once stdin has ended and every stdout line is JSON", async () => {
    const s = setup();
    s.stdin.write(startThread(1));
    s.stdin.write("garbage\n");
    s.stdin.end();
    await s.done;
    const lines = s.lines();
    expect(lines.length).toBeGreaterThanOrEqual(3);
    for (const l of lines) expect(() => JSON.parse(l)).not.toThrow();
  });

  it("keeps an invalid line between two valid ones from breaking the session", async () => {
    const s = setup();
    s.stdin.write(`${startThread(1)}{oops\n${startThread(3)}`);
    s.stdin.end();
    await s.done;
    const msgs = s.msgs();
    expect(msgs.filter((m) => m.result?.threadId)).toHaveLength(2);
    expect(msgs.some((m) => m.error?.code === -32700)).toBe(true);
  });

  it("shuts down on an EPIPE from stdout", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const s = setup();
    s.stdout.emit("error", Object.assign(new Error("write EPIPE"), { code: "EPIPE" }));
    await s.done;
    expect(err).toHaveBeenCalledWith("stdout error: write EPIPE");
  });

  it("shuts down when stdin errors or closes", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const a = setup();
    a.stdin.destroy(new Error("broken"));
    await a.done;
    expect(err).toHaveBeenCalledWith("stdin error: broken");
    const b = setup();
    b.stdin.destroy();
    await b.done;
  });

  it("finishes a running turn as interrupted when stdin ends and nothing more is written afterwards", async () => {
    const stdin = new PassThrough();
    const stdout = new PassThrough();
    let out = "";
    stdout.on("data", (c: Buffer) => (out += c.toString("utf8")));
    const done = runStdioServer({ provider: scriptedProvider([hangingStep()]), stdin, stdout });
    stdin.write(startThread(1));
    await vi.waitFor(() => expect(out).not.toBe(""));
    const threadId = JSON.parse(out.split("\n")[0]!).result.threadId;
    stdin.write(frame({ id: 2, method: "turn/start", params: { threadId, text: "x" } }));
    await new Promise((r) => setTimeout(r, 20));
    stdin.end();
    await done;
    const last = JSON.parse(out.trimEnd().split("\n").at(-1)!);
    expect(last).toMatchObject({
      method: "turn/completed",
      params: { turn: { status: "interrupted" } },
    });
  });

  it("delivers every line to a slow reader before it resolves", async () => {
    const stdin = new PassThrough();
    const got: string[] = [];
    const stdout = new Writable({
      highWaterMark: 1,
      write(chunk: Buffer, _enc, cb) {
        got.push(chunk.toString("utf8"));
        setTimeout(cb, 2);
      },
    });
    const done = runStdioServer({ provider: scriptedProvider([]), stdin, stdout });
    stdin.write(startThread(1));
    for (let i = 0; i < 20; i++) stdin.write("bad\n");
    stdin.end();
    await done;
    // 1 response + thread/started + 20 parse errors
    expect(got.join("").split("\n").filter(Boolean)).toHaveLength(22);
  });

  it("still resolves when stdout never drains", async () => {
    vi.useFakeTimers();
    const stdin = new PassThrough();
    const stdout = new Writable({ highWaterMark: 1, write() {} }); // never calls back
    let resolved = false;
    const done = runStdioServer({ provider: scriptedProvider([]), stdin, stdout }).then(
      () => (resolved = true),
    );
    stdin.write(startThread(1));
    stdin.end();
    await vi.advanceTimersByTimeAsync(1500);
    expect(resolved).toBe(false);
    await vi.advanceTimersByTimeAsync(1000);
    await done;
    expect(resolved).toBe(true);
  });
});
