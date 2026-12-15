// Runs in a worker thread so a runaway regex can be stopped with worker.terminate().
// Loaded as a .ts file by Node's built-in type stripping: keep it free of relative imports.
import { open, readFile, stat } from "node:fs/promises";
import { isMainThread, parentPort, workerData } from "node:worker_threads";

export interface GrepJob {
  pattern: string;
  flags: string;
  files: { abs: string; rel: string }[];
  maxMatches: number;
  maxLine: number;
  maxFileBytes: number;
  sniffBytes: number;
}

export interface GrepJobResult {
  lines: string[];
  capped: boolean;
}

async function looksBinary(abs: string, sniffBytes: number): Promise<boolean> {
  const fh = await open(abs, "r");
  try {
    const buf = Buffer.alloc(sniffBytes);
    const { bytesRead } = await fh.read(buf, 0, sniffBytes, 0);
    return buf.subarray(0, bytesRead).includes(0);
  } finally {
    await fh.close();
  }
}

/** Cuts `s` to at most `max` UTF-16 units without splitting a surrogate pair. */
function cut(s: string, max: number): string {
  if (s.length <= max) return s;
  const last = s.charCodeAt(max - 1);
  return s.slice(0, last >= 0xd800 && last <= 0xdbff ? max - 1 : max);
}

async function search(job: GrepJob): Promise<GrepJobResult> {
  const re = new RegExp(job.pattern, job.flags);
  const lines: string[] = [];
  for (const f of job.files) {
    try {
      if ((await stat(f.abs)).size > job.maxFileBytes) continue;
      if (await looksBinary(f.abs, job.sniffBytes)) continue;
      const fileLines = (await readFile(f.abs, "utf8")).split(/\r?\n/);
      for (let i = 0; i < fileLines.length; i++) {
        if (!re.test(fileLines[i]!)) continue;
        if (lines.length >= job.maxMatches) return { lines, capped: true };
        lines.push(`${f.rel}:${i + 1}: ${cut(fileLines[i]!, job.maxLine)}`);
      }
    } catch {
      continue; // unreadable file: skip
    }
  }
  return { lines, capped: false };
}

if (!isMainThread && parentPort) {
  parentPort.postMessage(await search(workerData as GrepJob));
}
