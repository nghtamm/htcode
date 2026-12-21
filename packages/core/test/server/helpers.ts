import type {
  MessagesRequest,
  MessagesResponse,
  ModelProvider,
  ModelStreamEvent,
} from "@htcode/providers";
import { vi } from "vitest";
import { ok, type Tool } from "../../src/tools/types.js";

type Opts = { signal?: AbortSignal } | undefined;
export type Step =
  MessagesResponse | ((req: MessagesRequest, opts: Opts) => AsyncGenerator<ModelStreamEvent>);

/** Answers request n with step n. A complete message is streamed as start, one delta per text block, message. */
export function scriptedProvider(steps: Step[]): ModelProvider & { requests: MessagesRequest[] } {
  const requests: MessagesRequest[] = [];
  return {
    requests,
    async *stream(req, opts): AsyncGenerator<ModelStreamEvent> {
      requests.push(structuredClone(req));
      const step = steps[requests.length - 1];
      if (!step) throw new Error("script exhausted");
      if (typeof step === "function") return yield* step(req, opts);
      yield { type: "message_start", model: step.model, usage: step.usage };
      for (const [index, block] of step.content.entries()) {
        if (block.type === "text") yield { type: "text_delta", index, text: block.text };
      }
      yield { type: "message", message: step };
    },
  };
}

/** Streams `partial` and then waits for the abort signal and throws, like a cancelled request. */
export function hangingStep(partial?: string): Step {
  return async function* (_req, opts) {
    yield {
      type: "message_start",
      model: "m",
      usage: { input_tokens: 1, output_tokens: 0 } as never,
    };
    if (partial) yield { type: "text_delta", index: 0, text: partial };
    await new Promise<void>((resolve) => {
      if (opts?.signal?.aborted) resolve();
      else opts?.signal?.addEventListener("abort", () => resolve(), { once: true });
    });
    throw new Error("aborted");
  };
}

export function writeTool(): Tool & { execute: ReturnType<typeof vi.fn> } {
  const execute = vi.fn(async () => ok("wrote"));
  return {
    readOnly: false,
    definition: {
      name: "write_thing",
      description: "writes",
      input_schema: { type: "object", properties: {} },
    },
    execute,
  };
}

export type Msg = {
  id?: string | number | null;
  method?: string;
  params?: any;
  result?: any;
  error?: { code: number; message: string };
};

export function labelOf(m: Msg): string {
  return m.method ?? (m.error ? "error" : "response");
}
