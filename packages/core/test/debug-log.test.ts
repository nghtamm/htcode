import { mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  APIError,
  APIUserAbortError,
  createAnthropicProvider,
  type MessagesRequest,
  type MessagesResponse,
  type ModelProvider,
  type ModelStreamEvent,
} from "@htcode/providers";
import { describe, expect, it, vi } from "vitest";
import { withDebugLog } from "../src/debug-log.js";

const req = { model: "m", max_tokens: 1, messages: [] } as unknown as MessagesRequest;
const res = { id: "msg_1", content: [] } as unknown as MessagesResponse;

/** A provider that yields `events` and then throws `error` if given. */
function scripted(events: ModelStreamEvent[], error?: unknown): ModelProvider {
  return {
    async *stream() {
      yield* events;
      if (error !== undefined) throw error;
    },
  };
}

const done: ModelStreamEvent[] = [{ type: "message", message: res }];

async function drain(p: ModelProvider): Promise<ModelStreamEvent[]> {
  const out: ModelStreamEvent[] = [];
  for await (const e of p.stream(req)) out.push(e);
  return out;
}

function tmp(): string {
  return join(mkdtempSync(join(tmpdir(), "htcode-dbg-")), "nested", "debug");
}

function readAll(dir: string): unknown[] {
  return readdirSync(dir)
    .sort()
    .map((f) => JSON.parse(readFileSync(join(dir, f), "utf8")));
}

describe("withDebugLog", () => {
  it("writes {request, response} on success", async () => {
    const dir = tmp();
    const events = await drain(withDebugLog(scripted(done), dir));
    expect(events).toEqual(done);
    expect(readAll(dir)).toEqual([{ request: req, response: res }]);
  });

  it("writes {request, error} on API error and rethrows the same error", async () => {
    const dir = tmp();
    const body = { type: "error", error: { type: "rate_limit_error", message: "slow down" } };
    const err = APIError.generate(429, body, undefined, new Headers());
    await expect(drain(withDebugLog(scripted([], err), dir))).rejects.toBe(err);
    expect(readAll(dir)).toEqual([
      {
        request: req,
        error: { status: 429, errorType: "rate_limit_error", message: "slow down" },
      },
    ]);
  });

  it("logs connection errors as network_error with the cause code", async () => {
    const dir = tmp();
    const provider = createAnthropicProvider({
      apiKey: "k",
      maxRetries: 0,
      fetch: (async () => {
        throw Object.assign(new Error("getaddrinfo failed"), { code: "ENOTFOUND" });
      }) as unknown as typeof fetch,
    });
    await expect(drain(withDebugLog(provider, dir))).rejects.toBeInstanceOf(APIError);
    expect(readAll(dir)).toEqual([
      {
        request: req,
        error: {
          status: 0,
          errorType: "network_error",
          message: "Connection to api.anthropic.com failed: ENOTFOUND",
        },
      },
    ]);
  });

  it("logs an aborted request as aborted, not as a network error", async () => {
    const dir = tmp();
    const err = new APIUserAbortError();
    await expect(drain(withDebugLog(scripted([], err), dir))).rejects.toBe(err);
    expect(readAll(dir)).toEqual([
      { request: req, error: { status: 0, errorType: "aborted", message: "Request aborted." } },
    ]);
  });

  it("does not throw and warns once when the write fails", async () => {
    const warn = vi.fn();
    const provider = withDebugLog(
      scripted(done),
      tmp(),
      async () => {
        throw new Error("disk full");
      },
      warn,
    );
    expect(await drain(provider)).toEqual(done);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith("debug log write failed: disk full");
  });

  it("logs {request, error} when the stream fails after some deltas", async () => {
    const dir = tmp();
    const body = { type: "error", error: { type: "overloaded_error", message: "Overloaded" } };
    const err = new APIError(undefined, body, undefined, new Headers(), "overloaded_error");
    const seen: ModelStreamEvent["type"][] = [];
    const provider = withDebugLog(
      scripted([{ type: "text_delta", index: 0, text: "Hi" }], err),
      dir,
    );
    await expect(
      (async () => {
        for await (const e of provider.stream(req)) seen.push(e.type);
      })(),
    ).rejects.toBe(err);
    expect(seen).toEqual(["text_delta"]);
    expect(readAll(dir)).toEqual([
      { request: req, error: { errorType: "overloaded_error", message: "Overloaded" } },
    ]);
  });

  it("logs {request, error} when the stream ends without a message event", async () => {
    const dir = tmp();
    await drain(withDebugLog(scripted([{ type: "text_delta", index: 0, text: "Hi" }]), dir));
    expect(readAll(dir)).toEqual([
      { request: req, error: { message: "stream ended without a message" } },
    ]);
  });

  it("logs one entry when the consumer stops iterating early", async () => {
    const dir = tmp();
    const provider = withDebugLog(
      scripted([{ type: "text_delta", index: 0, text: "Hi" }, ...done]),
      dir,
    );
    for await (const e of provider.stream(req)) if (e.type === "text_delta") break;
    expect(readAll(dir)).toEqual([
      { request: req, error: { message: "consumer stopped before the stream ended" } },
    ]);
  });

  it("logs the response when the consumer stops right after the message", async () => {
    const dir = tmp();
    const provider = withDebugLog(
      scripted([{ type: "text_delta", index: 0, text: "Hi" }, ...done]),
      dir,
    );
    for await (const e of provider.stream(req)) if (e.type === "message") break;
    expect(readAll(dir)).toEqual([{ request: req, response: res }]);
  });
});
