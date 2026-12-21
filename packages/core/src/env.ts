import { existsSync } from "node:fs";
import { join } from "node:path";

export const MISSING_KEY_MESSAGE =
  "Missing ANTHROPIC_API_KEY. Set it in your environment or in a .env file at the repo root.";

/** Loads `<repoRoot>/.env` when it exists, then returns the API key from the environment. */
export function loadApiKey(repoRoot: string): string | undefined {
  const envFile = join(repoRoot, ".env");
  if (existsSync(envFile)) process.loadEnvFile(envFile);
  return process.env.ANTHROPIC_API_KEY || undefined;
}
