import { describe, expect, it, vi } from "vitest";
import {
  APIConnectionError,
  APIError,
  APIUserAbortError,
  createAnthropicProvider,
  type MessagesRequest,
  type ModelStreamEvent,
} from "../src/index.js";

const req: MessagesRequest = {
  model: "m",
  max_tokens: 100,
  system: "sys",
  messages: [{ role: "user", content: "hi" }],
  output_config: { effort: "high" },
};

type Sse = [name: string, data: Record<string, unknown>];

function sse(events: Sse[]): string {
  return events.map(([name, data]) => `event: ${name}\ndata: ${JSON.stringify(data)}\n\n`).join("");
}

function sseResponse(body: string | ReadableStream<Uint8Array>): Response {
  return new Response(body, { status: 200, headers: { "content-type": "text/event-stream" } });
}

const start: Sse = [
  "message_start",
  {
    type: "message_start",
    message: {
      id: "msg_1",
      type: "message",
      role: "assistant",
      model: "m",
      content: [],
      stop_reason: null,
      stop_sequence: null,
      usage: { input_tokens: 7, output_tokens: 1 },
    },
  },
];

const stop: Sse[] = [
  [
    "message_delta",
    {
      type: "message_delta",
      delta: { stop_reason: "end_turn", stop_sequence: null },
      usage: { output_tokens: 2 },
    },
  ],
  ["message_stop", { type: "message_stop" }],
];

const blockStart = (index: number, block: Record<string, unknown>): Sse => [
  "content_block_start",
  { type: "content_block_start", index, content_block: block },
];
const blockDelta = (index: number, delta: Record<string, unknown>): Sse => [
  "content_block_delta",
  { type: "content_block_delta", index, delta },
];
const blockStop = (index: number): Sse => [
  "content_block_stop",
  { type: "content_block_stop", index },
];
const textDelta = (index: number, text: string): Sse =>
  blockDelta(index, { type: "text_delta", text });

const helloEvents: Sse[] = [
  start,
  blockStart(0, { type: "text", text: "" }),
  textDelta(0, "Hel"),
  textDelta(0, "lo"),
  blockStop(0),
  ...stop,
];

function setup(respond: () => Response | Promise<Response>) {
  const f = vi.fn(async (_url: unknown, _init?: unknown) => respond());
  const provider = createAnthropicProvider({
    apiKey: "k",
    fetch: f as unknown as typeof fetch,
    maxRetries: 0,
  });
  return { f, provider };
}

async function collect(it: AsyncIterable<ModelStreamEvent>): Promise<ModelStreamEvent[]> {
  const out: ModelStreamEvent[] = [];
  for await (const e of it) out.push(e);
  return out;
}

function lastMessage(events: ModelStreamEvent[]) {
  const last = events.at(-1);
  if (last?.type !== "message") throw new Error("no final message event");
  return last.message;
}

function headerOf(init: RequestInit, name: string): string | null {
  return new Headers(init.headers).get(name);
}

describe("createAnthropicProvider", () => {
  it("yields message_start, then text deltas in order, then the full message once", async () => {
    const { provider } = setup(() => sseResponse(sse(helloEvents)));
    const events = await collect(provider.stream(req));
    expect(events.map((e) => e.type)).toEqual([
      "message_start",
      "text_delta",
      "text_delta",
      "message",
    ]);
    expect(events[0]).toMatchObject({
      type: "message_start",
      model: "m",
      usage: { input_tokens: 7 },
    });
    expect(events[1]).toEqual({ type: "text_delta", index: 0, text: "Hel" });
    expect(events[2]).toEqual({ type: "text_delta", index: 0, text: "lo" });
    const message = lastMessage(events);
    expect(message.content).toMatchObject([{ type: "text", text: "Hello" }]);
    expect(message.stop_reason).toBe("end_turn");
    expect(message.usage.output_tokens).toBe(2);
  });

  it("sends stream: true and the M2 headers, and no sampling params", async () => {
    const { f, provider } = setup(() => sseResponse(sse(helloEvents)));
    await collect(provider.stream(req));
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url.startsWith("https://api.anthropic.com/v1/messages")).toBe(true);
    expect(init.method).toBe("POST");
    // SDK 1.21 sends the key as a Bearer token (not the raw x-api-key header of the M1 client).
    expect(headerOf(init, "authorization")).toBe("Bearer k");
    expect(headerOf(init, "anthropic-version")).toBe("2026-10-21");
    const body = JSON.parse(init.body as string);
    expect(body).toEqual({ ...req, stream: true });
    for (const key of ["temperature", "top_p", "top_k", "eager_input_streaming"]) {
      expect(body).not.toHaveProperty(key);
    }
  });

  it("ignores ANTHROPIC_BASE_URL and ANTHROPIC_AUTH_TOKEN from the environment", async () => {
    const saved = { url: process.env.ANTHROPIC_BASE_URL, tok: process.env.ANTHROPIC_AUTH_TOKEN };
    process.env.ANTHROPIC_BASE_URL = "http://example.invalid";
    process.env.ANTHROPIC_AUTH_TOKEN = "env-token";
    try {
      const { f, provider } = setup(() => sseResponse(sse(helloEvents)));
      await collect(provider.stream(req));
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

  it("parses a tool_use input sent in several input_json_delta parts", async () => {
    const { provider } = setup(() =>
      sseResponse(
        sse([
          start,
          blockStart(0, { type: "tool_use", id: "tu_1", name: "read_file", input: {} }),
          blockDelta(0, { type: "input_json_delta", partial_json: '{"pa' }),
          blockDelta(0, { type: "input_json_delta", partial_json: 'th": "a.' }),
          blockDelta(0, { type: "input_json_delta", partial_json: 'ts"}' }),
          blockStop(0),
          ...stop,
        ]),
      ),
    );
    const message = lastMessage(await collect(provider.stream(req)));
    expect(message.content).toMatchObject([
      { type: "tool_use", id: "tu_1", name: "read_file", input: { path: "a.ts" } },
    ]);
  });

  it("keeps thinking blocks with their signature in the final message", async () => {
    const { provider } = setup(() =>
      sseResponse(
        sse([
          start,
          blockStart(0, { type: "thinking", thinking: "", signature: "" }),
          blockDelta(0, { type: "thinking_delta", thinking: "hmm" }),
          blockDelta(0, { type: "signature_delta", signature: "sig-123" }),
          blockStop(0),
          blockStart(1, { type: "text", text: "" }),
          textDelta(1, "ok"),
          blockStop(1),
          ...stop,
        ]),
      ),
    );
    const events = await collect(provider.stream(req));
    // thinking has no delta event of its own: only text reaches the consumer live
    expect(events.filter((e) => e.type === "text_delta")).toEqual([
      { type: "text_delta", index: 1, text: "ok" },
    ]);
    expect(lastMessage(events).content).toMatchObject([
      { type: "thinking", thinking: "hmm", signature: "sig-123" },
      { type: "text", text: "ok" },
    ]);
  });

  it("rejects when the body ends before message_stop", async () => {
    const { provider } = setup(() => sseResponse(sse(helloEvents.slice(0, 4))));
    const seen: ModelStreamEvent[] = [];
    await expect(
      (async () => {
        for await (const e of provider.stream(req)) seen.push(e);
      })(),
    ).rejects.toThrow();
    expect(seen.map((e) => e.type)).not.toContain("message");
  });

  it("rejects with APIError when an SSE error event arrives mid-stream", async () => {
    const { provider } = setup(() =>
      sseResponse(
        sse([
          start,
          blockStart(0, { type: "text", text: "" }),
          textDelta(0, "Hi"),
          ["error", { type: "error", error: { type: "overloaded_error", message: "Overloaded" } }],
        ]),
      ),
    );
    const err = await collect(provider.stream(req)).catch((e) => e);
    expect(err).toBeInstanceOf(APIError);
    expect(err.type).toBe("overloaded_error");
  });

  it("rejects with APIUserAbortError when the signal aborts mid-stream", async () => {
    const enc = new TextEncoder();
    const ctrl = new AbortController();
    const { provider } = setup(() =>
      sseResponse(
        new ReadableStream<Uint8Array>({
          start(c) {
            c.enqueue(enc.encode(sse(helloEvents.slice(0, 3))));
          },
        }),
      ),
    );
    const seen: ModelStreamEvent[] = [];
    const run = (async () => {
      for await (const e of provider.stream(req, { signal: ctrl.signal })) {
        seen.push(e);
        if (e.type === "text_delta") ctrl.abort();
      }
    })();
    await expect(run).rejects.toBeInstanceOf(APIUserAbortError);
  });

  it("aborts the HTTP request when the consumer stops iterating early", async () => {
    const enc = new TextEncoder();
    let fetchSignal: AbortSignal | undefined;
    const f = vi.fn(async (_url: unknown, init?: RequestInit) => {
      fetchSignal = init?.signal ?? undefined;
      return sseResponse(
        new ReadableStream<Uint8Array>({
          start(c) {
            c.enqueue(enc.encode(sse(helloEvents.slice(0, 3))));
          },
        }),
      );
    });
    const provider = createAnthropicProvider({
      apiKey: "k",
      fetch: f as unknown as typeof fetch,
      maxRetries: 0,
    });
    for await (const e of provider.stream(req)) {
      if (e.type === "text_delta") break;
    }
    expect(fetchSignal?.aborted).toBe(true);
  });

  it("throws APIError with status and type on a 400", async () => {
    const { provider } = setup(
      () =>
        new Response(
          JSON.stringify({
            type: "error",
            error: { type: "invalid_request_error", message: "bad" },
          }),
          { status: 400, headers: { "content-type": "application/json" } },
        ),
    );
    const err = await collect(provider.stream(req)).catch((e) => e);
    expect(err).toBeInstanceOf(APIError);
    expect(err.status).toBe(400);
    expect(err.error.error.type).toBe("invalid_request_error");
    expect(err.message).toContain("bad");
  });

  it("re-exports the connection and abort error classes", async () => {
    const provider = createAnthropicProvider({
      apiKey: "k",
      fetch: (async () => {
        throw new Error("socket hang up");
      }) as unknown as typeof fetch,
      maxRetries: 0,
    });
    const err = await collect(provider.stream(req)).catch((e) => e);
    expect(err).toBeInstanceOf(APIConnectionError);
    expect(err).toBeInstanceOf(APIError);
    const abort: APIUserAbortError = new APIUserAbortError();
    expect(abort).toBeInstanceOf(APIError);
    expect(abort).not.toBeInstanceOf(APIConnectionError);
  });
});
