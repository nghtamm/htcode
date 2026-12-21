import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createAnthropicProvider, type ModelProvider } from "@htcode/providers";
import { withDebugLog } from "../debug-log.js";
import { loadApiKey, MISSING_KEY_MESSAGE } from "../env.js";
import { exitOnSignals } from "../signals.js";
import { runStdioServer } from "./stdio.js";

// stdout carries protocol lines only: anything that prints with console.log goes to stderr.
console.log = console.error;
console.info = console.error;
console.debug = console.error;

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../../../..");

async function main(): Promise<void> {
  const apiKey = loadApiKey(repoRoot);
  if (!apiKey) {
    console.error(MISSING_KEY_MESSAGE);
    process.exit(1);
  }
  let provider: ModelProvider = createAnthropicProvider({ apiKey });
  if (process.argv.includes("--debug")) {
    provider = withDebugLog(provider, join(repoRoot, ".htcode", "debug"));
  }
  await runStdioServer({ provider, stdin: process.stdin, stdout: process.stdout });
  // A turn that ignored the abort must not keep the process alive.
  process.exit(0);
}

exitOnSignals();

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : String(e));
  process.exit(1);
});
