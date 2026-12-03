import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { listFilesTool } from "../../src/tools/list-files.js";
import { makeCtx, makeTmp } from "./helpers.js";

describe("list_files", () => {
  it("lists non-recursively, dirs with slash, sorted, skipping .git and node_modules", async () => {
    const cwd = makeTmp();
    writeFileSync(join(cwd, "b.txt"), "");
    writeFileSync(join(cwd, "a.txt"), "");
    mkdirSync(join(cwd, "src"));
    writeFileSync(join(cwd, "src", "inner.ts"), "");
    mkdirSync(join(cwd, ".git"));
    mkdirSync(join(cwd, "node_modules"));
    const r = await listFilesTool.execute({}, makeCtx(cwd));
    expect(r.isError).toBe(false);
    expect(r.content.split("\n")).toEqual(["a.txt", "b.txt", "src/"]);
  });

  it("lists a subdirectory", async () => {
    const cwd = makeTmp();
    mkdirSync(join(cwd, "src"));
    writeFileSync(join(cwd, "src", "inner.ts"), "");
    const r = await listFilesTool.execute({ path: "src" }, makeCtx(cwd));
    expect(r.content).toBe("inner.ts");
  });

  it("errors on bad input, missing and outside paths", async () => {
    const ctx = makeCtx(makeTmp());
    const bad = await listFilesTool.execute({ path: 5 }, ctx);
    expect(bad.isError).toBe(true);
    expect(bad.content).toContain("path");
    expect((await listFilesTool.execute({ path: "nope" }, ctx)).isError).toBe(true);
    expect((await listFilesTool.execute({ path: ".." }, ctx)).isError).toBe(true);
  });
});
