import { spawn, spawnSync } from "node:child_process";
import { cp, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const repoRoot = fileURLToPath(new URL("../../../../", import.meta.url));
const script = join(repoRoot, "examples/drive-agent.mjs");
const fakeServer = join(repoRoot, "packages/core/test/server/fake-server.ts");
const TIME_LIMIT_MS = 20_000;

let base: string; // the script runs here, with --cwd project
let project: string;
let marker: string;

beforeEach(async () => {
  base = await mkdtemp(join(tmpdir(), "htcode-drive-"));
  project = join(base, "project");
  await cp(join(repoRoot, "fixtures/m1-sample"), project, { recursive: true });
  marker = `htcode-marker-${process.pid}-${Date.now()}`;
});

afterEach(async () => {
  spawnSync("pkill", ["-f", marker]); // never leave a sleep behind, even when a test failed
  await rm(base, { recursive: true, force: true });
});

interface Run {
  code: number | null;
  stdout: string;
  stderr: string;
  serverPid: number | null;
}

/** Runs the real script as a child process against the fake server. stdin: closed, or text kept open. */
async function run(
  args: string[],
  opts: {
    scenario: string;
    stdin?: string;
    env?: Record<string, string>;
    /** Send this signal to the script once its stdout shows the text. */
    signalWhen?: { text: string; signal: NodeJS.Signals };
  },
): Promise<Run> {
  const pidFile = join(base, "server.pid");
  const child = spawn(process.execPath, [script, ...args], {
    cwd: base,
    env: {
      ...process.env,
      HTCODE_SERVER: fakeServer,
      HTCODE_FAKE_SCENARIO: opts.scenario,
      HTCODE_FAKE_MARKER: marker,
      HTCODE_FAKE_PIDFILE: pidFile,
      ...opts.env,
    },
    stdio: ["pipe", "pipe", "pipe"],
  });
  let stdout = "";
  let stderr = "";
  let signalled = false;
  child.stdout.on("data", (c: Buffer) => {
    stdout += c.toString("utf8");
    const w = opts.signalWhen;
    if (w && !signalled && stdout.includes(w.text)) {
      signalled = true;
      child.kill(w.signal);
    }
  });
  child.stderr.on("data", (c: Buffer) => (stderr += c.toString("utf8")));
  child.stdin.on("error", () => {}); // the script may exit before reading it all
  if (opts.stdin === undefined) child.stdin.end();
  else child.stdin.write(opts.stdin); // left open on purpose
  const code = await new Promise<number | null>((resolve, reject) => {
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error(`script timed out\nstdout: ${stdout}\nstderr: ${stderr}`));
    }, TIME_LIMIT_MS);
    child.once("close", (c) => {
      clearTimeout(timer);
      resolve(c);
    });
  });
  const pid = await readFile(pidFile, "utf8").then(
    (t) => Number(t),
    () => null,
  );
  return { code, stdout, stderr, serverPid: pid };
}

const fixture = () => readFile(join(project, "src/sum.js"), "utf8");
const prompt = "Fix the failing test.";
const summary = (r: Run) =>
  /^turns: (\d+) \| items: started (\d+), completed (\d+) \| cost: \$\S+$/m.exec(r.stdout);

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

describe("examples/drive-agent.mjs", () => {
  it("drives a full task over stdio and fixes the file", { timeout: 30_000 }, async () => {
    const r = await run(["--cwd", "project", "--yes", prompt], { scenario: "fix" });
    expect(r.stderr).toBe("");
    expect(r.code).toBe(0);
    expect(await fixture()).toContain("a + b");
    expect(r.stdout).toContain("Fixed it.");
    const m = summary(r)!;
    expect(m).not.toBeNull();
    expect(m[1]).toBe("1");
    expect(Number(m[2])).toBeGreaterThan(0);
    expect(m[2]).toBe(m[3]);
  });

  it("asks on the terminal and runs the tools on y", { timeout: 30_000 }, async () => {
    const r = await run(["--cwd", "project", prompt], { scenario: "fix", stdin: "y\nyes\n" });
    expect(r.code).toBe(0);
    expect(r.stdout).toContain("edit_file");
    expect(await fixture()).toContain("a + b");
  });

  it("leaves the file unchanged when approvals are declined", { timeout: 30_000 }, async () => {
    const r = await run(["--cwd", "project", prompt], { scenario: "fix", stdin: "n\nno\n" });
    expect(r.code).toBe(0);
    expect(await fixture()).toContain("a - b");
    expect(r.stdout).toContain("declined");
    const m = summary(r)!;
    expect(m[2]).toBe(m[3]);
  });

  it("shows the whole tool input in the approval question", { timeout: 30_000 }, async () => {
    const r = await run(["--cwd", "project", "Run: long"], { scenario: "long-bash", stdin: "n\n" });
    expect(r.code).toBe(0);
    const question = r.stdout.split("\n").find((l) => l.startsWith("approve bash"))!;
    expect(question.length).toBeGreaterThan(300);
    expect(question).toContain(marker);
    expect(question).toContain("\\n\\u{7f}\\u{202e} echo");
    expect(r.stdout).toContain("declined");
  });

  it("treats a closed stdin as a decline", { timeout: 30_000 }, async () => {
    const r = await run(["--cwd", "project", prompt], { scenario: "fix" });
    expect(r.code).toBe(0);
    expect(await fixture()).toContain("a - b");
    expect(r.stdout).toContain("declined");
  });

  it("leaves no server process behind after the script exits", { timeout: 30_000 }, async () => {
    const r = await run(["--cwd", "project", "--yes", prompt], { scenario: "fix" });
    expect(r.serverPid).toBeGreaterThan(0);
    await vi.waitFor(() => expect(alive(r.serverPid!)).toBe(false), { timeout: 3000 });
  });

  it("interrupts the turn after the first tool call starts", { timeout: 30_000 }, async () => {
    const t0 = Date.now();
    const r = await run(["--cwd", "project", "--yes", "--interrupt-after", "300", "Run: sleep"], {
      scenario: "sleep",
    });
    expect(Date.now() - t0).toBeLessThan(10_000);
    expect(r.code).toBe(1);
    expect(r.stdout).toContain("interrupted");
    const m = summary(r)!;
    expect(m[2]).toBe(m[3]);
    await vi.waitFor(() => expect(alive(r.serverPid!)).toBe(false), { timeout: 3000 });
    await vi.waitFor(() => expect(spawnSync("pgrep", ["-f", marker]).status).toBe(1), {
      timeout: 3000,
    }); // 1 = no match
  });

  it("runs two prompts as two turns on one thread", { timeout: 30_000 }, async () => {
    const r = await run(["--cwd", "project", "--yes", "alpha-one", "beta-two"], {
      scenario: "two",
    });
    expect(r.code).toBe(0);
    expect(r.stdout).toContain("second answer saw the first prompt");
    expect(summary(r)![1]).toBe("2");
  });

  it("exits 1 with a message when the server dies early", { timeout: 30_000 }, async () => {
    const r = await run(["--cwd", "project", "--yes", prompt], { scenario: "crash" });
    expect(r.code).toBe(1);
    expect(r.stderr).toMatch(/server exited/);
  });

  it("exits 1 on an unknown flag without starting a server", { timeout: 30_000 }, async () => {
    const r = await run(["--cwd", "project", "--bogus", prompt], { scenario: "fix" });
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("--bogus");
    expect(r.serverPid).toBeNull();
  });

  it("does not read stdin with --yes", { timeout: 30_000 }, async () => {
    const r = await run(["--cwd", "project", "--yes", prompt], {
      scenario: "fix",
      stdin: "n\nn\n",
    });
    expect(r.code).toBe(0);
    expect(await fixture()).toContain("a + b");
  });

  it("sends no further prompt after an interrupted turn", { timeout: 30_000 }, async () => {
    const r = await run(
      ["--cwd", "project", "--yes", "--interrupt-after", "300", "Run: sleep", "second-prompt"],
      { scenario: "sleep" },
    );
    expect(r.code).toBe(1);
    expect(summary(r)![1]).toBe("1");
    expect(r.stdout).not.toContain("second-prompt");
  });

  it("stops the server when the script gets SIGTERM mid-turn", { timeout: 30_000 }, async () => {
    const r = await run(["--cwd", "project", "--yes", "Run: sleep"], {
      scenario: "sleep",
      signalWhen: { text: "[tool] bash", signal: "SIGTERM" },
    });
    expect(r.code).toBe(1);
    await vi.waitFor(() => expect(alive(r.serverPid!)).toBe(false), { timeout: 3000 });
    await vi.waitFor(() => expect(spawnSync("pgrep", ["-f", marker]).status).toBe(1), {
      timeout: 3000,
    });
  });

  it("fails cleanly when the server dies on turn/start", { timeout: 30_000 }, async () => {
    const r = await run(["--cwd", "project", "--yes", prompt], { scenario: "die-on-turn" });
    expect(r.code).toBe(1);
    expect(r.stderr).toMatch(/drive-agent: .*server exited/);
    expect(r.stderr).not.toMatch(/Unhandled|\n\s+at /);
  });
});
