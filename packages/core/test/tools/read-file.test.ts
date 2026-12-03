import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { readFileTool } from "../../src/tools/read-file.js";
import { makeCtx, makeTmp } from "./helpers.js";

describe("read_file", () => {
  it("returns numbered lines and records the path", async () => {
    const cwd = makeTmp();
    writeFileSync(join(cwd, "f.txt"), "alpha\nbeta\n");
    const ctx = makeCtx(cwd);
    const r = await readFileTool.execute({ path: "f.txt" }, ctx);
    expect(r.isError).toBe(false);
    expect(r.content).toContain("     1\talpha");
    expect(r.content).toContain("     2\tbeta");
    expect(ctx.readFiles.has(join(cwd, "f.txt"))).toBe(true);
  });

  it("honors offset and limit", async () => {
    const cwd = makeTmp();
    writeFileSync(join(cwd, "f.txt"), "one\ntwo\nthree\n");
    const r = await readFileTool.execute({ path: "f.txt", offset: 2, limit: 1 }, makeCtx(cwd));
    expect(r.content).toContain("     2\ttwo");
    expect(r.content).not.toContain("one");
    expect(r.content).not.toContain("three");
  });

  it("caps at 2000 lines with a continuation note", async () => {
    const cwd = makeTmp();
    const lines = Array.from({ length: 2500 }, (_, i) => `l${i + 1}`);
    writeFileSync(join(cwd, "big.txt"), lines.join("\n"));
    const r = await readFileTool.execute({ path: "big.txt" }, makeCtx(cwd));
    expect(r.isError).toBe(false);
    expect(r.content).toContain("  2000\tl2000");
    expect(r.content).not.toContain("l2001");
    expect(r.content).toMatch(/offset/);
  });

  it("truncates lines longer than 2000 chars", async () => {
    const cwd = makeTmp();
    writeFileSync(join(cwd, "long.txt"), "x".repeat(3000));
    const r = await readFileTool.execute({ path: "long.txt" }, makeCtx(cwd));
    expect(r.content).toContain("x".repeat(2000));
    expect(r.content).not.toContain("x".repeat(2001));
  });

  it("errors on binary files", async () => {
    const cwd = makeTmp();
    writeFileSync(join(cwd, "b.bin"), Buffer.from([0x61, 0x00, 0x62]));
    const r = await readFileTool.execute({ path: "b.bin" }, makeCtx(cwd));
    expect(r.isError).toBe(true);
  });

  it("errors on missing files and outside paths", async () => {
    const cwd = makeTmp();
    expect((await readFileTool.execute({ path: "nope.txt" }, makeCtx(cwd))).isError).toBe(true);
    expect((await readFileTool.execute({ path: "../x" }, makeCtx(cwd))).isError).toBe(true);
  });

  it("reports bad input without throwing", async () => {
    const ctx = makeCtx(makeTmp());
    const r = await readFileTool.execute({}, ctx);
    expect(r.isError).toBe(true);
    expect(r.content).toContain("path");
    const r2 = await readFileTool.execute({ path: "a", offset: "1" }, ctx);
    expect(r2.isError).toBe(true);
    expect(r2.content).toContain("offset");
    expect((await readFileTool.execute(null, ctx)).isError).toBe(true);
  });

  it("errors when offset is past the end and does not mark the file as read", async () => {
    const cwd = makeTmp();
    writeFileSync(join(cwd, "f.txt"), "a\nb\nc\n");
    const ctx = makeCtx(cwd);
    const r = await readFileTool.execute({ path: "f.txt", offset: 10 }, ctx);
    expect(r.isError).toBe(true);
    expect(r.content).toContain("offset 10 is past end of file (3 lines)");
    expect(ctx.readFiles.size).toBe(0);
  });
});
