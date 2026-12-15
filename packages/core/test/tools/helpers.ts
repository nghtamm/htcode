import { mkdirSync, mkdtempSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ToolContext } from "../../src/tools/types.js";

export function makeTmp(): string {
  return realpathSync(mkdtempSync(join(tmpdir(), "htcode-")));
}

export function makeCtx(cwd: string): ToolContext {
  return { cwd, readFiles: new Set<string>() };
}

/** Tree: src/a.ts, src/b.js, node_modules/x/i.js, bin.dat (NUL), link -> outside dir with foo.txt. */
export function makeTree(): string {
  const cwd = makeTmp();
  mkdirSync(join(cwd, "src"));
  writeFileSync(join(cwd, "src", "a.ts"), "const foo = 1\n");
  writeFileSync(join(cwd, "src", "b.js"), "foo()\n");
  mkdirSync(join(cwd, "node_modules", "x"), { recursive: true });
  writeFileSync(join(cwd, "node_modules", "x", "i.js"), "foo\n");
  writeFileSync(join(cwd, "bin.dat"), "\0foo");
  const outside = makeTmp();
  writeFileSync(join(outside, "foo.txt"), "foo\n");
  symlinkSync(outside, join(cwd, "link"));
  return cwd;
}
