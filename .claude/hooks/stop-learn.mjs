import { pathToFileURL } from "node:url";
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";

// ponytail: git status la xap xi cho "file doi trong luot nay" (gom ca thay doi cu chua commit).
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
      "Co file trong packages/core hoac packages/providers da doi nhung docs/learn/ chua doi. " +
        "Kiem tra co concept AI/agent moi can tai lieu khong (skill teach-concept). " +
        "Neu khong co concept moi, noi ro ly do roi dung lai.",
    );
    process.exit(2);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
