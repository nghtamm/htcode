import { describe, expect, it } from "vitest";
import {
  LineSplitter,
  encodeMessage,
  parseClientMessage,
  type ClientMessage,
} from "../src/index.js";

function parse(value: unknown) {
  return parseClientMessage(typeof value === "string" ? value : JSON.stringify(value));
}

function ok(value: unknown): ClientMessage {
  const r = parse(value);
  if (!r.ok) throw new Error(`expected ok, got ${JSON.stringify(r.error)}`);
  return r.message;
}

describe("encodeMessage", () => {
  it("round-trips a string with newline, U+2028 and emoji as one line", () => {
    const text = "a\nb\u2028c\u2029d \u{1F600}";
    const line = encodeMessage({ method: "item/delta", params: { text } });
    expect(line.endsWith("\n")).toBe(true);
    const body = line.slice(0, -1);
    expect(body).not.toMatch(/[\n\u2028\u2029]/);
    expect(JSON.parse(body).params.text).toBe(text);
  });
});

describe("LineSplitter", () => {
  it("splits two messages in one chunk and joins one message cut across chunks", () => {
    const s = new LineSplitter();
    expect(s.push('{"a":1}\n{"b":2}\n')).toEqual(['{"a":1}', '{"b":2}']);
    expect(s.push('{"c":')).toEqual([]);
    expect(s.push("3}\n")).toEqual(['{"c":3}']);
  });

  it("skips blank lines and accepts CRLF", () => {
    const s = new LineSplitter();
    expect(s.push("a\r\n\n\r\nb\n")).toEqual(["a", "b"]);
  });

  it("drops a CR that arrives in a different chunk than its LF, but only at the line end", () => {
    const s = new LineSplitter();
    expect(s.push("a\r")).toEqual([]);
    expect(s.push("\nb\rc\n")).toEqual(["a", "b\rc"]);
  });

  it("keeps an unfinished rest until its newline arrives", () => {
    const s = new LineSplitter();
    expect(s.push("abc")).toEqual([]);
    expect(s.push("")).toEqual([]);
    expect(s.push("def\n")).toEqual(["abcdef"]);
  });
});

describe("parseClientMessage: valid", () => {
  it("accepts each of the three methods with valid params", () => {
    expect(
      ok({
        id: 1,
        method: "thread/start",
        params: {
          cwd: "/tmp/x",
          model: "m",
          effort: "max",
          maxCostUsd: 0.5,
          maxRequestsPerTurn: 3,
          approvalPolicy: "never",
        },
      }),
    ).toEqual({
      id: 1,
      method: "thread/start",
      params: {
        cwd: "/tmp/x",
        model: "m",
        effort: "max",
        maxCostUsd: 0.5,
        maxRequestsPerTurn: 3,
        approvalPolicy: "never",
      },
    });
    expect(ok({ id: "a", method: "thread/start", params: { cwd: "/x" } })).toEqual({
      id: "a",
      method: "thread/start",
      params: { cwd: "/x" },
    });
    expect(ok({ id: 2, method: "turn/start", params: { threadId: "t", text: "hi" } })).toEqual({
      id: 2,
      method: "turn/start",
      params: { threadId: "t", text: "hi" },
    });
    expect(ok({ id: 3, method: "turn/interrupt", params: { threadId: "t" } })).toEqual({
      id: 3,
      method: "turn/interrupt",
      params: { threadId: "t" },
    });
  });

  it("accepts a response with result or error and does not validate the result", () => {
    expect(ok({ id: 7, result: { decision: "accept" } })).toEqual({
      id: 7,
      result: { decision: "accept" },
    });
    expect(ok({ id: 7, result: "whatever" })).toEqual({ id: 7, result: "whatever" });
    expect(ok({ id: 8, error: { code: -1, message: "no" } })).toEqual({
      id: 8,
      error: { code: -1, message: "no" },
    });
  });

  it.each([
    ["a string", "boom", { code: -32000, message: "client error" }],
    ["null", null, { code: -32000, message: "client error" }],
    ["a bad code", { code: "x", message: "m" }, { code: -32000, message: "m" }],
    ["a bad message", { code: 5, message: 7 }, { code: 5, message: "client error" }],
  ])("accepts a response whose error is %s and normalizes it", (_n, error, expected) => {
    expect(ok({ id: 9, error })).toEqual({ id: 9, error: expected });
  });

  it("lets error win over result in a response", () => {
    expect(ok({ id: 9, result: { decision: "accept" }, error: { code: 1, message: "m" } })).toEqual(
      {
        id: 9,
        error: { code: 1, message: "m" },
      },
    );
  });

  it("returns only the known fields and never carries __proto__ or extra data", () => {
    const line =
      '{"id":1,"extra":1,"method":"turn/start","params":{"threadId":"t","text":"hi","__proto__":{"polluted":true},"junk":1},"__proto__":{"x":1}}';
    const msg = ok(line);
    expect(msg).toEqual({ id: 1, method: "turn/start", params: { threadId: "t", text: "hi" } });
    expect(Object.keys(msg)).toEqual(["id", "method", "params"]);
    expect(Object.getPrototypeOf(msg)).toBe(Object.prototype);
    expect(Object.getPrototypeOf((msg as { params: object }).params)).toBe(Object.prototype);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });
});

describe("parseClientMessage: rejects", () => {
  it.each([
    ["not JSON", "{", -32700],
    ["an empty line", "", -32700],
    ["an array", "[]", -32600],
    ["a number", "5", -32600],
    ["null", "null", -32600],
    ["an object without method, result or error", { id: 1 }, -32600],
    ["a method that is not a string", { id: 1, method: 5 }, -32600],
    ["a request without id", { method: "turn/interrupt", params: { threadId: "t" } }, -32600],
    ["an id that is not a string or number", { id: true, method: "thread/start" }, -32600],
    ["an id that is not finite", '{"id":1e999,"method":"thread/start"}', -32600],
    ["params that is an array", { id: 1, method: "thread/start", params: [] }, -32602],
    ["params missing", { id: 1, method: "thread/start" }, -32602],
    ["an unknown method", { id: 1, method: "x/y" }, -32601],
    ["an inherited method name", { id: 1, method: "constructor" }, -32601],
    ["thread/start without cwd", { id: 1, method: "thread/start", params: {} }, -32602],
    ["thread/start with empty cwd", { id: 1, method: "thread/start", params: { cwd: "" } }, -32602],
    ["empty model", { id: 1, method: "thread/start", params: { cwd: "/x", model: "" } }, -32602],
    [
      "effort huge",
      { id: 1, method: "thread/start", params: { cwd: "/x", effort: "huge" } },
      -32602,
    ],
    [
      "maxCostUsd 0",
      { id: 1, method: "thread/start", params: { cwd: "/x", maxCostUsd: 0 } },
      -32602,
    ],
    [
      "maxCostUsd as a string",
      { id: 1, method: "thread/start", params: { cwd: "/x", maxCostUsd: "1" } },
      -32602,
    ],
    [
      "maxRequestsPerTurn 1.5",
      { id: 1, method: "thread/start", params: { cwd: "/x", maxRequestsPerTurn: 1.5 } },
      -32602,
    ],
    [
      "maxRequestsPerTurn 0",
      { id: 1, method: "thread/start", params: { cwd: "/x", maxRequestsPerTurn: 0 } },
      -32602,
    ],
    [
      "approvalPolicy auto",
      { id: 1, method: "thread/start", params: { cwd: "/x", approvalPolicy: "auto" } },
      -32602,
    ],
    [
      "turn/start text empty",
      { id: 1, method: "turn/start", params: { threadId: "t", text: "" } },
      -32602,
    ],
    [
      "turn/start text only whitespace",
      { id: 1, method: "turn/start", params: { threadId: "t", text: " \n\t" } },
      -32602,
    ],
    [
      "turn/start without threadId",
      { id: 1, method: "turn/start", params: { text: "hi" } },
      -32602,
    ],
    [
      "turn/interrupt with empty threadId",
      { id: 1, method: "turn/interrupt", params: { threadId: "" } },
      -32602,
    ],
  ])("rejects %s with code %i", (_name, input, code) => {
    const r = parse(input);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe(code);
  });

  it("names the wrong field in the message", () => {
    const r = parse({ id: 1, method: "thread/start", params: { cwd: "/x", effort: "huge" } });
    if (r.ok) throw new Error("expected error");
    expect(r.error.message).toContain("effort");
  });

  it("returns the request id in the error when the line had one, else null", () => {
    const a = parse({ id: 42, method: "x/y" });
    if (a.ok) throw new Error("expected error");
    expect(a.id).toBe(42);
    const b = parse({ id: "abc", method: "thread/start", params: {} });
    if (b.ok) throw new Error("expected error");
    expect(b.id).toBe("abc");
    const c = parse("{");
    if (c.ok) throw new Error("expected error");
    expect(c.id).toBeNull();
    const d = parse({ id: {}, method: "thread/start" });
    if (d.ok) throw new Error("expected error");
    expect(d.id).toBeNull();
    const e = parse([]);
    if (e.ok) throw new Error("expected error");
    expect(e.id).toBeNull();
  });

  it("never throws on odd input", () => {
    for (const line of ["\u0000", "{}", '{"id":null}', "\u2028", '"x"', "true"]) {
      expect(() => parseClientMessage(line)).not.toThrow();
    }
  });
});
