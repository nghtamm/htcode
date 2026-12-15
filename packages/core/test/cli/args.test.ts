import { describe, expect, it } from "vitest";
import { parseArgs } from "../../src/cli/args.js";

describe("parseArgs", () => {
  it("joins the prompt and applies defaults", () => {
    const r = parseArgs(["fix", "the", "test"]);
    if ("error" in r) throw new Error(r.error);
    expect(r.prompt).toBe("fix the test");
    expect(r.model).toBe("claude-haiku-5-5");
    expect(r.effort).toBe("low");
    expect(r.maxTurns).toBe(25);
    expect(r.debug).toBe(false);
  });

  it("parses flags", () => {
    const r = parseArgs(["--max-turns", "5", "--debug", "x"]);
    if ("error" in r) throw new Error(r.error);
    expect(r.maxTurns).toBe(5);
    expect(r.debug).toBe(true);
    expect(r.prompt).toBe("x");
  });

  it("rejects an empty prompt", () => {
    expect("error" in parseArgs([])).toBe(true);
  });

  it("rejects an invalid effort", () => {
    expect("error" in parseArgs(["--effort", "huge", "x"])).toBe(true);
  });

  it("rejects max-turns below 1", () => {
    expect("error" in parseArgs(["--max-turns", "0", "x"])).toBe(true);
  });

  it("parses --max-cost and defaults to 0.2", () => {
    const r = parseArgs(["--max-cost", "0.5", "x"]);
    if ("error" in r) throw new Error(r.error);
    expect(r.maxCostUsd).toBe(0.5);
    const d = parseArgs(["x"]);
    if ("error" in d) throw new Error(d.error);
    expect(d.maxCostUsd).toBe(0.2);
  });

  it("rejects a non-positive or non-numeric --max-cost", () => {
    expect("error" in parseArgs(["--max-cost", "0", "x"])).toBe(true);
    expect("error" in parseArgs(["--max-cost", "abc", "x"])).toBe(true);
  });
});
