import { mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  APIError,
  APIUserAbortError,
  createAnthropicSender,
  type MessagesRequest,
  type MessagesResponse,
} from "@htcode/providers";
import { describe, expect, it, vi } from "vitest";
import { withDebugLog } from "../../src/cli/debug-log.js";

const req = { model: "m", max_tokens: 1, messages: [] } as unknown as MessagesRequest;
const res = { id: "msg_1", content: [] } as unknown as MessagesResponse;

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
    const send = withDebugLog(async () => res, dir);
    expect(await send(req)).toBe(res);
    expect(readAll(dir)).toEqual([{ request: req, response: res }]);
  });

  it("writes {request, error} on API error and rethrows the same error", async () => {
    const dir = tmp();
    const body = { type: "error", error: { type: "rate_limit_error", message: "slow down" } };
    const err = APIError.generate(429, body, undefined, new Headers());
    const send = withDebugLog(async () => {
      throw err;
    }, dir);
    await expect(send(req)).rejects.toBe(err);
    expect(readAll(dir)).toEqual([
      {
        request: req,
        error: { status: 429, errorType: "rate_limit_error", message: "slow down" },
      },
    ]);
  });

  it("logs connection errors as network_error with the cause code", async () => {
    const dir = tmp();
    const sender = createAnthropicSender({
      apiKey: "k",
      maxRetries: 0,
      fetch: (async () => {
        throw Object.assign(new Error("getaddrinfo failed"), { code: "ENOTFOUND" });
      }) as unknown as typeof fetch,
    });
    const send = withDebugLog(sender, dir);
    await expect(send(req)).rejects.toBeInstanceOf(APIError);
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
    const send = withDebugLog(async () => {
      throw err;
    }, dir);
    await expect(send(req)).rejects.toBe(err);
    expect(readAll(dir)).toEqual([
      { request: req, error: { status: 0, errorType: "aborted", message: "Request aborted." } },
    ]);
  });

  it("does not throw and warns once when the write fails", async () => {
    const warn = vi.fn();
    const send = withDebugLog(
      async () => res,
      tmp(),
      async () => {
        throw new Error("disk full");
      },
      warn,
    );
    expect(await send(req)).toBe(res);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith("debug log write failed: disk full");
  });
});
