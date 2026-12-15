import { describe, expect, it, vi } from "vitest";
import {
  APIConnectionError,
  APIError,
  APIUserAbortError,
  createAnthropicSender,
  type MessagesRequest,
} from "../src/index.js";

const req: MessagesRequest = {
  model: "m",
  max_tokens: 100,
  system: "sys",
  messages: [{ role: "user", content: "hi" }],
  output_config: { effort: "high" },
};

const message = {
  id: "msg_1",
  type: "message",
  role: "assistant",
  model: "m",
  content: [{ type: "text", text: "ok" }],
  stop_reason: "end_turn",
  stop_sequence: null,
  usage: { input_tokens: 1, output_tokens: 2 },
};

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function setup(status: number, body: unknown) {
  const f = vi.fn(async (_url: unknown, _init?: unknown) => jsonResponse(status, body));
  const send = createAnthropicSender({
    apiKey: "k",
    fetch: f as unknown as typeof fetch,
    maxRetries: 0,
  });
  return { f, send };
}

function headerOf(init: RequestInit, name: string): string | null {
  return new Headers(init.headers).get(name);
}

describe("createAnthropicSender", () => {
  it("posts to /v1/messages with the api key and version 2026-10-21", async () => {
    const { f, send } = setup(200, message);
    await send(req);
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url.endsWith("/v1/messages")).toBe(true);
    expect(init.method).toBe("POST");
    // SDK 1.21 sends the key as a Bearer token (not the raw x-api-key header of the M1 client).
    expect(headerOf(init, "authorization")).toBe("Bearer k");
    expect(headerOf(init, "anthropic-version")).toBe("2026-10-21");
  });

  it("ignores ANTHROPIC_BASE_URL and ANTHROPIC_AUTH_TOKEN from the environment", async () => {
    const saved = {
      url: process.env.ANTHROPIC_BASE_URL,
      tok: process.env.ANTHROPIC_AUTH_TOKEN,
    };
    process.env.ANTHROPIC_BASE_URL = "http://example.invalid";
    process.env.ANTHROPIC_AUTH_TOKEN = "env-token";
    try {
      const { f, send } = setup(200, message);
      await send(req);
      const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
      expect(url.startsWith("https://api.anthropic.com/v1/messages")).toBe(true);
      expect(headerOf(init, "authorization")).toBe("Bearer k");
    } finally {
      if (saved.url === undefined) delete process.env.ANTHROPIC_BASE_URL;
      else process.env.ANTHROPIC_BASE_URL = saved.url;
      if (saved.tok === undefined) delete process.env.ANTHROPIC_AUTH_TOKEN;
      else process.env.ANTHROPIC_AUTH_TOKEN = saved.tok;
    }
  });

  it("sends the request body unchanged and never adds sampling params", async () => {
    const { f, send } = setup(200, message);
    await send(req);
    const [, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    const body = JSON.parse(init.body as string);
    expect(body).toEqual(req);
    for (const key of ["temperature", "top_p", "top_k"]) expect(body).not.toHaveProperty(key);
  });

  it("returns the parsed Message", async () => {
    const { send } = setup(200, message);
    const res = await send(req);
    expect(res.stop_reason).toBe("end_turn");
    expect(res.usage.input_tokens).toBe(1);
  });

  it("throws APIError with status and type on a 400", async () => {
    const { send } = setup(400, {
      type: "error",
      error: { type: "invalid_request_error", message: "bad" },
    });
    const err = await send(req).catch((e) => e);
    expect(err).toBeInstanceOf(APIError);
    expect(err.status).toBe(400);
    expect(err.error.error.type).toBe("invalid_request_error");
    expect(err.message).toContain("bad");
  });

  it("re-exports the connection and abort error classes", async () => {
    const f = vi.fn(async () => {
      throw new Error("socket hang up");
    });
    const send = createAnthropicSender({
      apiKey: "k",
      fetch: f as unknown as typeof fetch,
      maxRetries: 0,
    });
    const err: APIConnectionError = await send(req).catch((e) => e);
    expect(err).toBeInstanceOf(APIConnectionError);
    expect(err).toBeInstanceOf(APIError);
    const abort: APIUserAbortError = new APIUserAbortError();
    expect(abort).toBeInstanceOf(APIError);
    expect(abort).not.toBeInstanceOf(APIConnectionError);
  });
});
