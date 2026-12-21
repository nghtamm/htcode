import { execSync } from "node:child_process";
import { getEventListeners } from "node:events";
import { existsSync, readFileSync, readdirSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { bashTool, killAllBashGroups } from "../../src/tools/bash.js";
import { makeCtx, makeTmp } from "./helpers.js";

/** "sleep 31.7" -> "[s]leep 31.7": the regex no longer matches the sh that runs pgrep/pkill. */
function selfSafe(pattern: string): string {
  return `[${pattern[0]}]${pattern.slice(1)}`;
}

function pgrep(pattern: string): string {
  try {
    return execSync(`pgrep -f "${selfSafe(pattern)}"`, { encoding: "utf8" }).trim();
  } catch {
    return "";
  }
}

const MARKERS = [
  "sleep 31.7",
  "sleep 43.21",
  "sleep 37.3",
  "htcode-cap-probe",
  "htcode-pgrp-probe",
];

describe("bash", () => {
  const savedKey = process.env.ANTHROPIC_API_KEY;
  const savedBase = process.env.ANTHROPIC_BASE_URL;
  afterEach(() => {
    if (savedKey === undefined) delete process.env.ANTHROPIC_API_KEY;
    else process.env.ANTHROPIC_API_KEY = savedKey;
    if (savedBase === undefined) delete process.env.ANTHROPIC_BASE_URL;
    else process.env.ANTHROPIC_BASE_URL = savedBase;
    for (const marker of MARKERS) {
      try {
        execSync(`pkill -9 -f "${selfSafe(marker)}"`, { stdio: "ignore" });
      } catch {
        // nothing to kill
      }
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

  it("does not pass any other ANTHROPIC_* variable to the child", async () => {
    process.env.ANTHROPIC_BASE_URL = "http://fake.invalid";
    const r = await bashTool.execute(
      { command: "echo [$ANTHROPIC_BASE_URL]; env | grep -c ^ANTHROPIC_ || true" },
      makeCtx(makeTmp()),
    );
    expect(r.content).toContain("[]");
    expect(r.content).not.toContain("fake.invalid");
    expect(r.content).toContain("0\n");
  });

  it("times out and kills the command", async () => {
    const t = Date.now();
    const r = await bashTool.execute(
      { command: "sleep 37.3", timeout_ms: 200 },
      makeCtx(makeTmp()),
    );
    expect(r.isError).toBe(true);
    expect(r.content).toContain("timed out");
    expect(Date.now() - t).toBeLessThan(2000);
    await new Promise((res) => setTimeout(res, 200));
    expect(pgrep("sleep 37.3")).toBe("");
  });

  it("does not report a timeout when the command exited before it", async () => {
    // perl leaves the process group, so it keeps the pipes open after bash has exited.
    const r = await bashTool.execute(
      {
        command: "perl -e 'setpgrp(0,0); sleep 2' htcode-pgrp-probe & sleep 0.1; exit 0",
        timeout_ms: 300,
      },
      makeCtx(makeTmp()),
    );
    expect(r.content).not.toContain("timed out");
    expect(r.content).toContain("exit code: 0");
    expect(r.isError).toBe(false);
  });

  it("reports the signal when the command has no exit code", async () => {
    const r = await bashTool.execute({ command: "kill -9 $$" }, makeCtx(makeTmp()));
    expect(r.isError).toBe(true);
    expect(r.content).toContain("exit code: none (SIGKILL)");
  });

  it("rejects a non-integer timeout_ms", async () => {
    const cwd = makeTmp();
    const r = await bashTool.execute({ command: "touch ran", timeout_ms: 1.5 }, makeCtx(cwd));
    expect(r.isError).toBe(true);
    expect(r.content).toContain("timeout_ms");
    expect(existsSync(join(cwd, "ran"))).toBe(false);
  });

  it("reports a spawn failure for a cwd that does not exist", async () => {
    const r = await bashTool.execute(
      { command: "echo hi" },
      makeCtx(join(makeTmp(), "does-not-exist")),
    );
    expect(r.isError).toBe(true);
    expect(r.content).toContain("Failed to start bash");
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

  it("keeps head and tail when the full output cannot be written", async () => {
    const cwd = makeTmp();
    writeFileSync(join(cwd, ".htcode"), "a file where the spill directory should be");
    const r = await bashTool.execute(
      { command: "printf 'START'; head -c 40000 /dev/zero | tr '\\0' a; printf 'END'" },
      makeCtx(cwd),
    );
    expect(r.isError).toBe(false);
    expect(r.content.startsWith("START")).toBe(true);
    expect(r.content).toMatch(
      /\[\.\.\. 20008 characters omitted; could not write full output: .+\]/,
    );
    expect(r.content).toContain("aaaEND\nexit code: 0");
    expect(r.content.length).toBeLessThan(21000);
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
    expect(pgrep("htcode-cap-probe")).toBe("");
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

  it("kills the process group when the signal aborts", async () => {
    const ac = new AbortController();
    setTimeout(() => ac.abort(), 400);
    const started = Date.now();
    const r = await bashTool.execute(
      { command: "sleep 31.7 & echo $!; wait" },
      { ...makeCtx(makeTmp()), signal: ac.signal },
    );
    expect(Date.now() - started).toBeLessThan(2000);
    expect(r.isError).toBe(true);
    expect(r.interrupted).toBe(true);
    expect(r.content).toContain("Command interrupted by the user.");
    const pid = Number(r.content.split("\n")[0]);
    expect(Number.isInteger(pid)).toBe(true);
    await new Promise((res) => setTimeout(res, 200));
    expect(() => process.kill(pid, 0)).toThrow();
    expect(pgrep("sleep 31.7")).toBe("");
  });

  // A descendant in its own session survives the group kill and keeps the pipes open,
  // which opens the 1 s grace window. The afterEach pkill removes it.
  const DETACHED = (marker: string) =>
    `perl -e 'use POSIX; if (fork == 0) { POSIX::setsid(); exec "sleep", "${marker}" }'`;

  it("does not report an interrupt for a command that already timed out", async () => {
    const ac = new AbortController();
    setTimeout(() => ac.abort(), 700);
    const r = await bashTool.execute(
      { command: `${DETACHED("43.21")}; sleep 31.7`, timeout_ms: 300 },
      { ...makeCtx(makeTmp()), signal: ac.signal },
    );
    expect(r.content).toContain("timed out");
    expect(r.content).not.toContain("interrupted");
    expect(r.interrupted).toBeUndefined();
  });

  it("does not report an interrupt for a command that killed itself", async () => {
    const ac = new AbortController();
    setTimeout(() => ac.abort(), 500);
    const r = await bashTool.execute(
      { command: `${DETACHED("37.3")}; kill -9 $$` },
      { ...makeCtx(makeTmp()), signal: ac.signal },
    );
    expect(r.content).not.toContain("interrupted");
    expect(r.interrupted).toBeUndefined();
  });

  it("removes its abort listener after a normal run", async () => {
    const ac = new AbortController();
    await bashTool.execute({ command: "echo hi" }, { ...makeCtx(makeTmp()), signal: ac.signal });
    expect(getEventListeners(ac.signal, "abort")).toHaveLength(0);
  });

  it("does not start the command when the signal is already aborted", async () => {
    const cwd = makeTmp();
    const file = join(cwd, "ran.txt");
    const r = await bashTool.execute(
      { command: `echo hi > ${file}` },
      { ...makeCtx(cwd), signal: AbortSignal.abort() },
    );
    expect(r.isError).toBe(true);
    expect(r.interrupted).toBe(true);
    expect(r.content).toContain("Command interrupted by the user.");
    expect(existsSync(file)).toBe(false);
  });
});
