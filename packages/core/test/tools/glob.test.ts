import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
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

  it("skips a symlinked file that points outside cwd", async () => {
    const cwd = makeTmp();
    const outside = makeTmp();
    writeFileSync(join(outside, "secret.txt"), "x");
    symlinkSync(join(outside, "secret.txt"), join(cwd, "escape.txt"));
    writeFileSync(join(cwd, "inside.txt"), "x");
    const r = await globTool.execute({ pattern: "*.txt" }, makeCtx(cwd));
    expect(r.content).toBe("inside.txt");
  });

  it("skips node_modules nested at any depth", async () => {
    const cwd = makeTree();
    mkdirSync(join(cwd, "src", "deep", "node_modules", "y"), { recursive: true });
    writeFileSync(join(cwd, "src", "deep", "node_modules", "y", "z.ts"), "x");
    writeFileSync(join(cwd, "src", "deep", "kept.ts"), "x");
    const r = await globTool.execute({ pattern: "**/*.ts" }, makeCtx(cwd));
    expect(r.content).toBe("src/a.ts\nsrc/deep/kept.ts");
  });

  it("skips a symlink whose real path is inside node_modules", async () => {
    const cwd = makeTree();
    symlinkSync(join(cwd, "node_modules", "x", "i.js"), join(cwd, "linked.js"));
    const r = await globTool.execute({ pattern: "**/*.js" }, makeCtx(cwd));
    expect(r.content).toBe("src/b.js");
  });

  it("lists a file once when a symlink inside cwd points to it", async () => {
    const cwd = makeTree();
    symlinkSync(join(cwd, "src", "a.ts"), join(cwd, "alias.ts"));
    const r = await globTool.execute({ pattern: "**/*.ts" }, makeCtx(cwd));
    expect(r.content).toBe("src/a.ts");
  });

  it("lists files of a real .git dir only when path points at it", async () => {
    const cwd = makeTmp();
    mkdirSync(join(cwd, ".git"));
    writeFileSync(join(cwd, ".git", "config"), "x");
    mkdirSync(join(cwd, ".github"));
    writeFileSync(join(cwd, ".github", "ci.yml"), "x");
    // control: an explicit dot-dir pattern does match
    expect((await globTool.execute({ pattern: ".github/*" }, makeCtx(cwd))).content).toBe(
      ".github/ci.yml",
    );
    expect((await globTool.execute({ pattern: ".git/*" }, makeCtx(cwd))).content).toBe(
      "No files matched.",
    );
    expect((await globTool.execute({ pattern: "*", path: ".git" }, makeCtx(cwd))).content).toBe(
      ".git/config",
    );
  });

  it("searches inside node_modules when path points there", async () => {
    const r = await globTool.execute(
      { pattern: "**/*", path: "node_modules/x" },
      makeCtx(makeTree()),
    );
    expect(r.content).toBe("node_modules/x/i.js");
  });

  it("skips a symlink into node_modules when the search root is a subdirectory", async () => {
    const cwd = makeTree();
    symlinkSync(join(cwd, "node_modules", "x", "i.js"), join(cwd, "src", "linked.js"));
    const r = await globTool.execute({ pattern: "**/*.js", path: "src" }, makeCtx(cwd));
    expect(r.content).toBe("src/b.js");
  });
});
