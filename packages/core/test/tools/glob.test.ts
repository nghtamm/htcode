import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { globTool } from "../../src/tools/glob.js";
import { makeCtx, makeTmp, makeTree } from "./helpers.js";

describe("glob", () => {
  it("matches files relative to cwd, sorted", async () => {
    const r = await globTool.execute({ pattern: "**/*.ts" }, makeCtx(makeTree()));
    expect(r.isError).toBe(false);
    expect(r.content).toBe("src/a.ts");
    const all = await globTool.execute({ pattern: "src/*" }, makeCtx(makeTree()));
    expect(all.content).toBe("src/a.ts\nsrc/b.js");
  });

  it("skips node_modules, .git and symlink escapes", async () => {
    const cwd = makeTree();
    mkdirSync(join(cwd, ".git"));
    writeFileSync(join(cwd, ".git", "config"), "x");
    const r = await globTool.execute({ pattern: "**/*" }, makeCtx(cwd));
    expect(r.content).not.toContain("node_modules");
    expect(r.content).not.toContain(".git");
    expect(r.content).not.toContain("link");
    expect(r.content).not.toContain("foo.txt");
    expect(r.content).toContain("src/a.ts");
    const via = await globTool.execute({ pattern: "link/*" }, makeCtx(cwd));
    expect(via.content).toBe("No files matched.");
  });

  it("errors when path is a file", async () => {
    const r = await globTool.execute({ pattern: "*", path: "src/a.ts" }, makeCtx(makeTree()));
    expect(r.isError).toBe(true);
    expect(r.content).toContain("path must be a directory");
  });

  it("rejects a path outside cwd", async () => {
    const r = await globTool.execute({ pattern: "*", path: "../" }, makeCtx(makeTree()));
    expect(r.isError).toBe(true);
  });

  it("reports no matches and caps at 500", async () => {
    const cwd = makeTmp();
    expect((await globTool.execute({ pattern: "*.zzz" }, makeCtx(cwd))).content).toBe(
      "No files matched.",
    );
    for (let i = 0; i < 510; i++) writeFileSync(join(cwd, `f${i}.txt`), "");
    const r = await globTool.execute({ pattern: "*.txt" }, makeCtx(cwd));
    const lines = r.content.split("\n");
    expect(lines).toHaveLength(501);
    expect(lines[500]).toBe("[10 more matches not shown]");
  });

  it("errors on bad input", async () => {
    expect((await globTool.execute({}, makeCtx(makeTmp()))).isError).toBe(true);
  });
});
