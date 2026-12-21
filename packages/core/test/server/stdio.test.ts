import { PassThrough } from "node:stream";
import { describe, expect, it } from "vitest";
import { runStdioServer } from "../../src/server/stdio.js";
import { fakeMessage, text } from "../agent/helpers.js";
import { scriptedProvider } from "./helpers.js";

function setup(steps = [fakeMessage([text("hi")], "end_turn")]) {
  const stdin = new PassThrough();
  const stdout = new PassThrough();
  let out = "";
  stdout.on("data", (c: Buffer) => (out += c.toString("utf8")));
  const done = runStdioServer({ provider: scriptedProvider(steps), stdin, stdout });
  const lines = () => out.split("\n").filter(Boolean);
  return { stdin, stdout, done, lines, raw: () => out };
}

describe("runStdioServer", () => {
  it("handles a command split over two chunks in the middle of an emoji", async () => {
    const s = setup();
    const line = Buffer.from(
      JSON.stringify({ id: 1, method: "thread/start", params: { cwd: process.cwd() } }) + "\n",
    );
    const emoji = Buffer.from(
      JSON.stringify({ id: 2, method: "turn/start", params: { threadId: "x", text: "a 😀 b" } }) +
        "\n",
    );
    s.stdin.write(line);
    const cut = emoji.indexOf(0xf0) + 2; // inside the 4-byte sequence
    s.stdin.write(emoji.subarray(0, cut));
    await new Promise((r) => setTimeout(r, 10));
    s.stdin.write(emoji.subarray(cut));
    s.stdin.end();
    await s.done;
    const msgs = s.lines().map((l) => JSON.parse(l));
    expect(msgs[0]).toMatchObject({ id: 1, result: { threadId: expect.any(String) } });
    // thread "x" is unknown: a clean -32602 proves the line was parsed whole
    expect(msgs.find((m) => m.id === 2)).toMatchObject({ error: { code: -32602 } });
  });

  it("resolves once stdin has ended and every stdout line is JSON", async () => {
    const s = setup();
    s.stdin.write(
      JSON.stringify({ id: 1, method: "thread/start", params: { cwd: process.cwd() } }) + "\n",
    );
    s.stdin.write("garbage\n");
    s.stdin.end();
    await s.done;
    const lines = s.lines();
    expect(lines.length).toBeGreaterThanOrEqual(3);
    for (const l of lines) expect(() => JSON.parse(l)).not.toThrow();
  });

  it("keeps an invalid line between two valid ones from breaking the session", async () => {
    const s = setup();
    const start = JSON.stringify({ id: 1, method: "thread/start", params: { cwd: process.cwd() } });
    s.stdin.write(`${start}\n{oops\n${start.replace('"id":1', '"id":3')}\n`);
    s.stdin.end();
    await s.done;
    const msgs = s.lines().map((l) => JSON.parse(l));
    expect(msgs.filter((m) => m.result?.threadId)).toHaveLength(2);
    expect(msgs.some((m) => m.error?.code === -32700)).toBe(true);
  });

  it("shuts down on an EPIPE from stdout", async () => {
    const s = setup();
    s.stdout.emit("error", Object.assign(new Error("write EPIPE"), { code: "EPIPE" }));
    await s.done;
  });

  it("shuts down when stdin errors or closes", async () => {
    const a = setup();
    a.stdin.destroy(new Error("broken"));
    await a.done;
    const b = setup();
    b.stdin.destroy();
    await b.done;
  });

  it("finishes a running turn as interrupted when stdin ends and nothing more is written afterwards", async () => {
    const { hangingStep } = await import("./helpers.js");
    const stdin = new PassThrough();
    const stdout = new PassThrough();
    let out = "";
    stdout.on("data", (c: Buffer) => (out += c.toString("utf8")));
    const done = runStdioServer({ provider: scriptedProvider([hangingStep()]), stdin, stdout });
    stdin.write(
      JSON.stringify({ id: 1, method: "thread/start", params: { cwd: process.cwd() } }) + "\n",
    );
    await new Promise((r) => setTimeout(r, 10));
    const threadId = JSON.parse(out.split("\n")[0]!).result.threadId;
    stdin.write(
      JSON.stringify({ id: 2, method: "turn/start", params: { threadId, text: "x" } }) + "\n",
    );
    await new Promise((r) => setTimeout(r, 20));
    stdin.end();
    await done;
    const last = JSON.parse(out.trimEnd().split("\n").at(-1)!);
    expect(last).toMatchObject({
      method: "turn/completed",
      params: { turn: { status: "interrupted" } },
    });
  });
});
