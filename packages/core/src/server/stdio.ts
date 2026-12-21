import type { Readable, Writable } from "node:stream";
import { LineSplitter } from "@htcode/protocol";
import type { ModelProvider } from "@htcode/providers";
import { createServer } from "./server.js";

/**
 * Serves one client on stdin/stdout. Resolves once the client is gone (stdin ended, closed or
 * failed, or stdout broke, e.g. EPIPE) and the shutdown is done.
 */
export function runStdioServer(opts: {
  provider: ModelProvider;
  stdin: Readable;
  stdout: Writable;
}): Promise<void> {
  const { stdin, stdout } = opts;
  return new Promise<void>((resolve) => {
    const server = createServer({
      provider: opts.provider,
      write: (line) => {
        stdout.write(line);
      },
    });
    const splitter = new LineSplitter();
    let gone = false;
    const clientGone = (): void => {
      if (gone) return;
      gone = true;
      server.shutdown().then(resolve, (e: unknown) => {
        console.error(`shutdown failed: ${e instanceof Error ? e.message : String(e)}`);
        resolve();
      });
    };

    stdin.setEncoding("utf8");
    stdin.on("data", (chunk: string) => {
      for (const line of splitter.push(chunk)) server.handleLine(line);
    });
    stdin.on("end", clientGone);
    stdin.on("close", clientGone);
    stdin.on("error", (e) => {
      console.error(`stdin error: ${e.message}`);
      clientGone();
    });
    stdout.on("error", (e) => {
      console.error(`stdout error: ${e.message}`);
      clientGone();
    });
  });
}
