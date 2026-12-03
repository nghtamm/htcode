import { describe, expect, it, vi } from "vitest";
import { AnthropicHttpError, createMessage, type MessagesRequest } from "../src/index.js";

const req: MessagesRequest = {
  model: "m",
  max_tokens: 100,
  system: "sys",
  messages: [{ role: "user", content: "hi" }],
};

function jsonResponse(status: number, body: unknown): Response {
  return new Response(typeof body === "string" ? body : JSON.stringify(body), { status });
}

describe("createMessage", () => {
  it("sends the right url, method, headers and body", async () => {
    const f = vi.fn(async () =>
      jsonResponse(200, {
        id: "1",
        model: "m",
        content: [],
        stop_reason: "end_turn",
        usage: { input_tokens: 1, output_tokens: 1 },
      }),
    );
    await createMessage(req, { apiKey: "k", fetch: f as unknown as typeof fetch });
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.anthropic.com/v1/messages");
    expect(init.method).toBe("POST");
    expect(init.headers).toEqual({
      "x-api-key": "k",
      "anthropic-version": "2026-10-21",
      "content-type": "application/json",
    });
    expect(JSON.parse(init.body as string)).toEqual(req);
    expect(init.body as string).not.toContain("temperature");
  });

  it("returns 200 response intact including unknown and thinking blocks", async () => {
    const body = {
      id: "1",
      model: "m",
      content: [
        { type: "server_thing", x: 1 },
        { type: "thinking", thinking: "hmm", signature: "sig" },
      ],
      stop_reason: "end_turn",
      usage: { input_tokens: 1, output_tokens: 2 },
    };
    const f = vi.fn(async () => jsonResponse(200, body));
    const res = await createMessage(req, { apiKey: "k", fetch: f as unknown as typeof fetch });
    expect(res).toEqual(body);
  });

  it("throws AnthropicHttpError on 401 with parsed error body", async () => {
    const f = vi.fn(async () =>
      jsonResponse(401, {
        type: "error",
        error: { type: "authentication_error", message: "invalid x-api-key" },
      }),
    );
    const err = await createMessage(req, {
      apiKey: "k",
      fetch: f as unknown as typeof fetch,
    }).catch((e) => e);
    expect(err).toBeInstanceOf(AnthropicHttpError);
    expect(err.status).toBe(401);
    expect(err.errorType).toBe("authentication_error");
    expect(err.message).toContain("invalid x-api-key");
  });

  it("throws errorType unknown on non-JSON error body", async () => {
    const f = vi.fn(async () => jsonResponse(529, "<html>overloaded</html>"));
    const err = await createMessage(req, {
      apiKey: "k",
      fetch: f as unknown as typeof fetch,
    }).catch((e) => e);
    expect(err).toBeInstanceOf(AnthropicHttpError);
    expect(err.status).toBe(529);
    expect(err.errorType).toBe("unknown");
  });

  it("wraps network failures as status 0 network_error", async () => {
    const f = vi.fn(async () => {
      throw new TypeError("fetch failed");
    });
    const err = await createMessage(req, {
      apiKey: "k",
      fetch: f as unknown as typeof fetch,
    }).catch((e) => e);
    expect(err).toBeInstanceOf(AnthropicHttpError);
    expect(err.status).toBe(0);
    expect(err.errorType).toBe("network_error");
  });

  it("keeps the network error cause code in the message", async () => {
    const f = vi.fn(async () => {
      throw new TypeError("fetch failed", { cause: { code: "ENOTFOUND" } });
    });
    const err = await createMessage(req, {
      apiKey: "k",
      fetch: f as unknown as typeof fetch,
    }).catch((e) => e);
    expect(err.message).toBe("fetch failed (ENOTFOUND)");
  });
});
