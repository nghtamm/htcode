import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { checkBash } from "../.claude/hooks/pre-bash.mjs";
import { checkWrite } from "../.claude/hooks/pre-write.mjs";
import { checkDashes } from "../.claude/hooks/post-write.mjs";
import { needsLearnNote } from "../.claude/hooks/stop-learn.mjs";

const bash = (command: string) => checkBash({ tool_input: { command } });
const write = (file_path: string, content: string) =>
  checkWrite({ tool_name: "Write", tool_input: { file_path, content } });

describe("checkBash", () => {
  it("blocks Co-Authored-By in git commit", () => {
    expect(bash('git commit -m "x\n\nCo-Authored-By: Claude <a@b>"').block).toBe(true);
  });
  it("allows a clean git commit", () => {
    expect(bash('git commit -m "feat: x"').block).toBe(false);
  });
  it("blocks git add .env", () => {
    expect(bash("git add .env").block).toBe(true);
  });
  it("allows git add .env.example", () => {
    expect(bash("git add .env.example").block).toBe(false);
  });
  it("blocks an API key in a command", () => {
    const key = "sk-ant-" + "abcdefghij12";
    expect(bash(`curl -H "x-api-key: ${key}" https://example.com`).block).toBe(true);
  });
  it("allows a short sk-ant- prefix", () => {
    expect(bash("echo sk-ant-").block).toBe(false);
  });
  it("blocks gh pr merge", () => {
    expect(bash("gh pr merge 3 --squash").block).toBe(true);
    expect(bash("git fetch && gh pr merge 3").block).toBe(true);
    expect(bash("gh pr create --base main").block).toBe(false);
    expect(bash('git commit -m "chore: block gh pr merge"').block).toBe(false);
  });
});

describe("checkWrite", () => {
  it("blocks writing .env", () => {
    expect(write("/repo/.env", "A=1").block).toBe(true);
  });
  it("allows .env.example", () => {
    expect(write("/repo/.env.example", "A=1").block).toBe(false);
  });
  it("blocks API-key-like content", () => {
    expect(write("/repo/a.ts", "const k = '" + "sk-ant-" + "abcdefghij12" + "'").block).toBe(true);
  });
  it("blocks built-in loop names under packages/", () => {
    expect(write("/repo/packages/core/src/a.ts", "const maxSteps = 3").block).toBe(true);
  });
  it("allows the same content in docs/learn", () => {
    expect(write("/repo/docs/learn/x.md", "const maxSteps = 3").block).toBe(false);
  });
  it("checks new_string for Edit", () => {
    const r = checkWrite({
      tool_name: "Edit",
      tool_input: { file_path: "/repo/packages/core/a.ts", new_string: "toolRunner()" },
    });
    expect(r.block).toBe(true);
  });
});

describe("checkDashes", () => {
  it("reports lines with em or en dash", () => {
    expect(checkDashes("a\nb \u2014 c\nd\u2013e")).toEqual([2, 3]);
  });
  it("ignores hyphen", () => {
    expect(checkDashes("a - b")).toEqual([]);
  });
});

describe("needsLearnNote", () => {
  it("true when core changed without docs/learn", () => {
    expect(needsLearnNote(["packages/core/src/agent/loop.ts"])).toBe(true);
  });
  it("false when docs/learn changed too", () => {
    expect(needsLearnNote(["packages/core/src/agent/loop.ts", "docs/learn/agent-loop.md"])).toBe(
      false,
    );
  });
  it("false for unrelated files", () => {
    expect(needsLearnNote(["CLAUDE.md"])).toBe(false);
  });
});

const runHook = (file: string, input: unknown) =>
  spawnSync("node", [`.claude/hooks/${file}`], {
    input: JSON.stringify(input),
    encoding: "utf8",
  });

describe("hook main exit contract", () => {
  it("pre-bash exits 2 with stderr for Co-Authored-By commit", () => {
    const r = runHook("pre-bash.mjs", {
      tool_input: { command: 'git commit -m "x\n\nCo-Authored-By: Claude <a@b>"' },
    });
    expect(r.status).toBe(2);
    expect(r.stderr.length).toBeGreaterThan(0);
  });
  it("pre-bash exits 0 for a clean commit", () => {
    const r = runHook("pre-bash.mjs", { tool_input: { command: 'git commit -m "feat: x"' } });
    expect(r.status).toBe(0);
  });
  it("pre-write exits 2 for a .env Write", () => {
    const r = runHook("pre-write.mjs", {
      tool_name: "Write",
      tool_input: { file_path: "/repo/.env", content: "A=1" },
    });
    expect(r.status).toBe(2);
    expect(r.stderr.length).toBeGreaterThan(0);
  });
  it("stop-learn exits 0 when stop_hook_active", () => {
    const r = runHook("stop-learn.mjs", { stop_hook_active: true });
    expect(r.status).toBe(0);
  });
});
