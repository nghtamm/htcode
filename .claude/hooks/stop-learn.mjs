import { pathToFileURL } from "node:url";
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";

// ponytail: git status approximates "files changed this turn" (includes older uncommitted changes).
export function needsLearnNote(changedPaths) {
  const codeChanged = changedPaths.some(
    (p) => p.startsWith("packages/core/") || p.startsWith("packages/providers/"),
  );
  const learnChanged = changedPaths.some((p) => p.startsWith("docs/learn/"));
  return codeChanged && !learnChanged;
}

function main() {
  let input = {};
  try {
    input = JSON.parse(readFileSync(0, "utf8"));
  } catch {}
  if (input.stop_hook_active === true) process.exit(0);
  const cwd = process.env.CLAUDE_PROJECT_DIR || process.cwd();
  const git = spawnSync("git", ["status", "--porcelain"], { cwd, encoding: "utf8" });
  if (git.status !== 0) process.exit(0);
  const paths = git.stdout
    .split("\n")
    .filter(Boolean)
    .map((l) => l.slice(3).split(" -> ").pop());
  if (needsLearnNote(paths)) {
    console.error(
      "packages/core or packages/providers changed but docs/learn/ did not. " +
        "Check for a new AI/agent concept that needs a note (teach-concept skill). " +
        "If there is none, say why and stop.",
    );
    process.exit(2);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
