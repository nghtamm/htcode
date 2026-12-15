import { existsSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createAnthropicSender } from "@htcode/providers";
import { runAgent, type CreateMessageFn } from "../agent/loop.js";
import { killAllBashGroups } from "../tools/bash.js";
import { defaultTools } from "../tools/registry.js";
import { parseArgs } from "./args.js";
import { withDebugLog } from "./debug-log.js";
import { formatError, formatEvent, formatSummary, type TurnTokens } from "./print.js";

const MAX_TOKENS = 16000;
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

  let send: CreateMessageFn = createAnthropicSender({ apiKey });
  if (args.debug) send = withDebugLog(send, join(repoRoot, ".htcode", "debug"));

  const perTurn: TurnTokens[] = [];
  const result = await runAgent({
    createMessage: send,
    tools: defaultTools(),
    cwd,
    prompt: args.prompt,
    model: args.model,
    maxTokens: MAX_TOKENS,
    effort: args.effort,
    maxTurns: args.maxTurns,
    maxCostUsd: args.maxCostUsd,
    onEvent: (e) => {
      if (e.type === "turn_usage") {
        perTurn.push({
          input_tokens: e.usage.input_tokens,
          output_tokens: e.usage.output_tokens,
          cache_read_input_tokens: e.usage.cache_read_input_tokens ?? 0,
          cache_creation_input_tokens: e.usage.cache_creation_input_tokens ?? 0,
        });
      }
      console.log(formatEvent(e));
    },
  });

  console.log(`\n${formatSummary(result, perTurn)}`);
  if (result.stopReason !== "end_turn") process.exitCode = 1;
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
