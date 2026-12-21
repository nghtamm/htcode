import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { MessagesResponse, ModelProvider } from "@htcode/providers";
import { describeError } from "./errors.js";

export type WriteFn = (file: string, content: string) => Promise<void>;

async function defaultWrite(file: string, content: string): Promise<void> {
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, content);
}

/**
 * Wraps a provider so every request is logged to `dir` (one JSON file per turn), with the
 * complete message once the stream ends or the error if it fails. Logging is best-effort: a failed write prints a
 * warning and never fails the run.
 */
export function withDebugLog(
  inner: ModelProvider,
  dir: string,
  write: WriteFn = defaultWrite,
  warn: (line: string) => void = (line) => console.error(line),
): ModelProvider {
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  let turn = 0;

  const log = async (body: unknown): Promise<void> => {
    turn += 1;
    try {
      await write(join(dir, `${stamp}-turn${turn}.json`), JSON.stringify(body, null, 2));
    } catch (e) {
      warn(`debug log write failed: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  return {
    async *stream(req, opts) {
      let message: MessagesResponse | undefined;
      try {
        for await (const ev of inner.stream(req, opts)) {
          if (ev.type === "message") message = ev.message;
          yield ev;
        }
      } catch (e) {
        // M1 shape {status, errorType, message}; undefined fields drop out of the JSON.
        const { status, errorType, message } = describeError(e);
        await log({ request: req, error: { status, errorType, message } });
        throw e;
      }
      await log({ request: req, response: message });
    },
  };
}
