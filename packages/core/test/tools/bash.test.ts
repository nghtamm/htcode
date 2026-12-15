import { execSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { bashTool, killAllBashGroups } from "../../src/tools/bash.js";
import { makeCtx, makeTmp } from "./helpers.js";

function pgrep(pattern: string): string {
  try {
    return execSync(`pgrep -f "${pattern}"`, { encoding: "utf8" }).trim();
  } catch {
    return "";
  }
}

describe("bash", () => {
  const savedKey = process.env.ANTHROPIC_API_KEY;
  afterEach(() => {
    if (savedKey === undefined) delete process.env.ANTHROPIC_API_KEY;
    else process.env.ANTHROPIC_API_KEY = savedKey;
    try {
      execSync('pkill -9 -f "sleep 31.7"; pkill -9 -f "sleep 43.21"; pkill -9 -f htcode-cap-probe');
    } catch {
      // nothing to kill
    }
  });

  it("runs a command in cwd and reports the exit code", async () => {
    const cwd = makeTmp();
    const r = await bashTool.execute({ command: "pwd" }, makeCtx(cwd));
    expect(r.isError).toBe(false);
    expect(r.content).toContain(realpathSync(cwd));
    expect(r.content).toContain("exit code: 0");
  });

  it("marks non-zero exit as error and keeps stderr", async () => {
    const r = await bashTool.execute({ command: "echo oops >&2; exit 3" }, makeCtx(makeTmp()));
    expect(r.isError).toBe(true);
    expect(r.content).toContain("oops");
    expect(r.content).toContain("exit code: 3");
  });

  it("does not pass ANTHROPIC_* variables to the child", async () => {
    process.env.ANTHROPIC_API_KEY = "x";
    const r = await bashTool.execute({ command: "echo [$ANTHROPIC_API_KEY]" }, makeCtx(makeTmp()));
    expect(r.content).toContain("[]");
  });

  it("times out and kills the command", async () => {
    const t = Date.now();
    const r = await bashTool.execute({ command: "sleep 5", timeout_ms: 200 }, makeCtx(makeTmp()));
    expect(r.isError).toBe(true);
    expect(r.content).toContain("timed out");
    expect(Date.now() - t).toBeLessThan(2000);
  });

  it("returns promptly and kills background children", async () => {
    const t = Date.now();
    const r = await bashTool.execute({ command: "sleep 31.7 & echo started" }, makeCtx(makeTmp()));
    expect(Date.now() - t).toBeLessThan(2000);
    expect(r.content).toContain("started");
    await new Promise((res) => setTimeout(res, 200));
    expect(pgrep("sleep 31.7")).toBe("");
  });

  it("spills long output to a file with a preview", async () => {
    const cwd = makeTmp();
    const r = await bashTool.execute(
      { command: "head -c 40000 /dev/zero | tr '\\0' a" },
      makeCtx(cwd),
    );
    expect(r.content.length).toBeLessThan(21000);
    expect(r.content).toContain(".htcode/tool-output/");
    const dir = join(cwd, ".htcode", "tool-output");
    const files = readdirSync(dir);
    expect(files).toHaveLength(1);
    const full = readFileSync(join(dir, files[0]!), "utf8");
    expect(full.startsWith("a".repeat(40000))).toBe(true);
    expect(readFileSync(join(cwd, ".htcode", ".gitignore"), "utf8")).toBe("*\n");
  });

  it("rejects a timeout above 600000 ms", async () => {
    const cwd = makeTmp();
    const r = await bashTool.execute({ command: "touch ran", timeout_ms: 600001 }, makeCtx(cwd));
    expect(r.isError).toBe(true);
    expect(existsSync(join(cwd, "ran"))).toBe(false);
  });

  it("caps endless output, kills the command and spills", async () => {
    const cwd = makeTmp();
    const t = Date.now();
    const r = await bashTool.execute({ command: "yes htcode-cap-probe" }, makeCtx(cwd));
    expect(Date.now() - t).toBeLessThan(20000);
    expect(r.isError).toBe(true);
    expect(r.content).toContain("Output limit of 10000000 characters reached; command killed.");
    expect(r.content).toContain(".htcode/tool-output/");
    await new Promise((res) => setTimeout(res, 200));
    expect(() => execSync("pgrep -f htcode-cap-probe", { stdio: "pipe" })).toThrow();
  });

  it("keeps a multibyte character that is split across two chunks", async () => {
    const r = await bashTool.execute(
      { command: "printf '\\xe2\\x82'; sleep 0.3; printf '\\xac'" },
      makeCtx(makeTmp()),
    );
    expect(r.content).toContain("\u20ac");
    expect(r.content).not.toContain("\ufffd");
  });

  it("killAllBashGroups kills commands that are still running", async () => {
    const p = bashTool.execute({ command: "sleep 43.21" }, makeCtx(makeTmp()));
    for (let i = 0; i < 50 && pgrep("sleep 43.21") === ""; i++) {
      await new Promise((res) => setTimeout(res, 100));
    }
    expect(pgrep("sleep 43.21")).not.toBe("");
    killAllBashGroups();
    const r = await p;
    expect(r.isError).toBe(true);
    await new Promise((res) => setTimeout(res, 200));
    expect(pgrep("sleep 43.21")).toBe("");
  });
});
