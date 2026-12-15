import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createGrepTool, grepTool } from "../../src/tools/grep.js";
import { makeCtx, makeTmp, makeTree } from "./helpers.js";

describe("grep", () => {
  it("returns path:line: text for matches", async () => {
    const r = await grepTool.execute({ pattern: "foo" }, makeCtx(makeTree()));
    expect(r.isError).toBe(false);
    expect(r.content.split("\n")).toEqual(["src/a.ts:1: const foo = 1", "src/b.js:1: foo()"]);
  });

  it("filters by glob and supports ignore_case", async () => {
    const r = await grepTool.execute(
      { pattern: "FOO", glob: "**/*.ts", ignore_case: true },
      makeCtx(makeTree()),
    );
    expect(r.content).toBe("src/a.ts:1: const foo = 1");
  });

  it("skips binary files, node_modules and symlink escapes", async () => {
    const r = await grepTool.execute({ pattern: "foo" }, makeCtx(makeTree()));
    expect(r.content).not.toContain("bin.dat");
    expect(r.content).not.toContain("node_modules");
    expect(r.content).not.toContain("link");
    expect(r.content).not.toContain("foo.txt");
  });

  it("searches a single file when path is a file", async () => {
    const r = await grepTool.execute({ pattern: "foo", path: "src/a.ts" }, makeCtx(makeTree()));
    expect(r.isError).toBe(false);
    expect(r.content).toBe("src/a.ts:1: const foo = 1");
  });

  it("treats a glob without a slash as matching at any depth", async () => {
    const r = await grepTool.execute({ pattern: "foo", glob: "*.ts" }, makeCtx(makeTree()));
    expect(r.content).toBe("src/a.ts:1: const foo = 1");
  });

  it("reports an invalid regex as an error", async () => {
    const r = await grepTool.execute({ pattern: "(" }, makeCtx(makeTree()));
    expect(r.isError).toBe(true);
  });

  it("rejects a path outside cwd and reports no matches", async () => {
    const ctx = makeCtx(makeTree());
    expect((await grepTool.execute({ pattern: "foo", path: ".." }, ctx)).isError).toBe(true);
    expect((await grepTool.execute({ pattern: "nomatch" }, ctx)).content).toBe("No matches.");
  });

  it("caps output at 200 matches and truncates long lines", async () => {
    const cwd = makeTmp();
    writeFileSync(join(cwd, "big.txt"), "hit\n".repeat(250));
    const r = await grepTool.execute({ pattern: "hit" }, makeCtx(cwd));
    const lines = r.content.split("\n");
    expect(lines).toHaveLength(201);
    expect(lines[200]).toBe("[more matches not shown, narrow the pattern or path]");
    writeFileSync(join(cwd, "long.txt"), "x".repeat(1000));
    const l = await grepTool.execute({ pattern: "^x", glob: "long.txt" }, makeCtx(cwd));
    expect(l.content).toBe(`long.txt:1: ${"x".repeat(300)}`);
  });

  it("skips files over 1 MB", async () => {
    const cwd = makeTmp();
    writeFileSync(join(cwd, "big.txt"), "foo\n" + "x".repeat(1024 * 1024));
    writeFileSync(join(cwd, "small.txt"), "foo\n");
    const r = await grepTool.execute({ pattern: "foo" }, makeCtx(cwd));
    expect(r.content).toBe("small.txt:1: foo");
  });

  it("skips a symlinked file that points outside cwd", async () => {
    const cwd = makeTmp();
    const outside = makeTmp();
    writeFileSync(join(outside, "secret.txt"), "foo\n");
    symlinkSync(join(outside, "secret.txt"), join(cwd, "escape.txt"));
    const r = await grepTool.execute({ pattern: "foo" }, makeCtx(cwd));
    expect(r.content).toBe("No matches.");
  });

  it("searches inside a real .git dir only when path points at it", async () => {
    const cwd = makeTmp();
    mkdirSync(join(cwd, ".git"));
    writeFileSync(join(cwd, ".git", "config"), "foo\n");
    writeFileSync(join(cwd, "a.txt"), "foo\n");
    const ctx = makeCtx(cwd);
    expect((await grepTool.execute({ pattern: "foo" }, ctx)).content).toBe("a.txt:1: foo");
    expect((await grepTool.execute({ pattern: "foo", path: ".git" }, ctx)).content).toBe(
      ".git/config:1: foo",
    );
  });

  it("searches inside node_modules when path points there", async () => {
    const r = await grepTool.execute(
      { pattern: "foo", path: "node_modules/x" },
      makeCtx(makeTree()),
    );
    expect(r.content).toBe("node_modules/x/i.js:1: foo");
  });

  it("does not split a surrogate pair when it truncates a line", async () => {
    const cwd = makeTmp();
    writeFileSync(join(cwd, "emoji.txt"), "x".repeat(299) + "\u{1F600}" + "tail");
    const r = await grepTool.execute({ pattern: "tail" }, makeCtx(cwd));
    expect(r.content).toBe(`emoji.txt:1: ${"x".repeat(299)}`);
    expect(r.content).not.toMatch(/[\ud800-\udbff](?![\udc00-\udfff])/);
  });

  it("stops a catastrophic regex after the timeout with an error", async () => {
    const cwd = makeTmp();
    writeFileSync(join(cwd, "evil.txt"), "a".repeat(40) + "b\n");
    const grep = createGrepTool({ timeoutMs: 1000 });
    const r = await grep.execute({ pattern: "(a+)+$" }, makeCtx(cwd));
    expect(r.isError).toBe(true);
    expect(r.content).toBe(
      "Search timed out after 1000 ms; narrow the path or simplify the pattern.",
    );
  }, 5000);
});
