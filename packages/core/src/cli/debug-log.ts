import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { APIError } from "@htcode/providers";
import type { CreateMessageFn } from "../agent/loop.js";
import { connectionErrorMessage } from "./print.js";

export type WriteFn = (file: string, content: string) => Promise<void>;

async function defaultWrite(file: string, content: string): Promise<void> {
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, content);
}

/**
 * Wraps a createMessage function so every request is logged to `dir`
 * (one JSON file per turn). Logging is best-effort: a failed write prints a
 * warning and never fails the run.
 */
export function withDebugLog(
  inner: CreateMessageFn,
  dir: string,
  write: WriteFn = defaultWrite,
  warn: (line: string) => void = (line) => console.error(line),
): CreateMessageFn {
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

  return async (req) => {
    try {
      const response = await inner(req);
      await log({ request: req, response });
      return response;
    } catch (e) {
      const error =
        e instanceof APIError && e.status === undefined
          ? { status: 0, errorType: "network_error", message: connectionErrorMessage(e) }
          : e instanceof APIError
            ? { status: e.status, message: e.message }
            : { message: e instanceof Error ? e.message : String(e) };
      await log({ request: req, error });
      throw e;
    }
  };
}
