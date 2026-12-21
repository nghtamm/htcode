import { existsSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createAnthropicProvider, type ModelProvider } from "@htcode/providers";
import { runAgent } from "../agent/loop.js";
import { killAllBashGroups } from "../tools/bash.js";
import { parseArgs } from "./args.js";
import { withDebugLog } from "./debug-log.js";
import { formatError, formatEvent, formatSummary, turnTokens, type TurnTokens } from "./print.js";
import { agentOptions, exitCodeFor } from "./run.js";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../../../..");

async function main(): Promise<void> {
  const envFile = join(repoRoot, ".env");
  if (existsSync(envFile)) process.loadEnvFile(envFile);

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

  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    console.error(
      "Missing ANTHROPIC_API_KEY. Set it in your environment or in a .env file at the repo root.",
    );
    process.exit(1);
  }

  let provider: ModelProvider = createAnthropicProvider({ apiKey });
  if (args.debug) provider = withDebugLog(provider, join(repoRoot, ".htcode", "debug"));

  const perTurn: TurnTokens[] = [];
  const result = await runAgent(
    agentOptions(args, cwd, provider, (e) => {
      if (e.type === "turn_usage") perTurn.push(turnTokens(e.usage));
      // Deltas are written as they arrive, without a newline; assistant_text then prints only the newline.
      if (e.type === "text_delta") process.stdout.write(formatEvent(e));
      else console.log(formatEvent(e));
    }),
  );

  console.log(`\n${formatSummary(result, perTurn)}`);
  process.exitCode = exitCodeFor(result.stopReason);
}

// bash children run in their own process group, so a terminal signal reaches only node.
for (const [signal, code] of [
  ["SIGINT", 130],
  ["SIGTERM", 143],
  ["SIGHUP", 129],
] as const) {
  process.on(signal, () => {
    killAllBashGroups();
    process.exit(code);
  });
}

main().catch((e: unknown) => {
  console.error(formatError(e));
  process.exit(1);
});
