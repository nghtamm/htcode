import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { grepTool } from "../../src/tools/grep.js";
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
});
