import { realpathSync } from "node:fs";
import { isAbsolute, relative, resolve, sep } from "node:path";

/**
 * Resolves `p` against `cwd` and follows symlinks. Returns the real absolute
 * path, or null when it escapes `cwd` (or does not exist).
 */
export function resolveInsideCwd(cwd: string, p: string): string | null {
  try {
    const realCwd = realpathSync(cwd);
    const real = realpathSync(resolve(realCwd, p));
    const rel = relative(realCwd, real);
    if (rel === ".." || rel.startsWith(".." + sep) || isAbsolute(rel)) return null;
    return real;
  } catch {
    return null;
  }
}
