import { statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createAnthropicProvider, type ModelProvider } from "@htcode/providers";
import { runAgent } from "../agent/loop.js";
import { parseArgs } from "./args.js";
import { withDebugLog } from "../debug-log.js";
import { loadApiKey, MISSING_KEY_MESSAGE } from "../env.js";
import { exitOnSignals } from "../signals.js";
import {
  createEventPrinter,
  formatError,
  formatSummary,
  turnTokens,
  type TurnTokens,
} from "./print.js";
import { agentOptions, exitCodeFor } from "./run.js";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../../../..");

async function main(): Promise<void> {
  const apiKey = loadApiKey(repoRoot);

  const args = parseArgs(process.argv.slice(2));
  if ("error" in args) {
    console.error(args.error);
    process.exit(1);
  }

  const cwd = resolve(args.cwd);
  if (!statSync(cwd, { throwIfNoEntry: false })?.isDirectory()) {
    console.error(`Error: --cwd is not a directory: ${args.cwd}`);
    process.exit(1);
  }

  if (!apiKey) {
    console.error(MISSING_KEY_MESSAGE);
    process.exit(1);
  }

  let provider: ModelProvider = createAnthropicProvider({ apiKey });
  if (args.debug) provider = withDebugLog(provider, join(repoRoot, ".htcode", "debug"));

  const print = createEventPrinter(process.stdout);
  const perTurn: TurnTokens[] = [];
  const result = await runAgent(
    agentOptions(args, cwd, provider, (e) => {
      if (e.type === "turn_usage") perTurn.push(turnTokens(e.usage));
      print(e);
    }),
  );

  console.log(`\n${formatSummary(result, perTurn)}`);
  process.exitCode = exitCodeFor(result.stopReason);
}

exitOnSignals();

main().catch((e: unknown) => {
  console.error(formatError(e));
  process.exit(1);
});
