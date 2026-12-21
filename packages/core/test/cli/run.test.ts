import type { MessagesRequest } from "@htcode/providers";
import { describe, expect, it } from "vitest";
import { runAgent } from "../../src/agent/loop.js";
import { parseArgs } from "../../src/cli/args.js";
import { agentOptions, exitCodeFor } from "../../src/cli/run.js";
import { fakeMessage, providerFrom, toolUse } from "../agent/helpers.js";

describe("exitCodeFor", () => {
  it("is 0 only on end_turn", () => {
    expect(exitCodeFor("end_turn")).toBe(0);
    for (const r of ["max_turns", "max_tokens", "max_cost", "refusal", "other"] as const) {
      expect(exitCodeFor(r), r).toBe(1);
    }
  });
});

describe("agentOptions", () => {
  const args = parseArgs(["--max-cost", "0.15", "--max-turns", "7", "--effort", "high", "go"]);
  if ("error" in args) throw new Error(args.error);

  it("passes every parsed flag to runAgent", () => {
    const provider = providerFrom(async () => fakeMessage([], "end_turn"));
    const opts = agentOptions(args, "/tmp/project", provider, () => {});
    expect(opts).toMatchObject({
      cwd: "/tmp/project",
      prompt: "go",
      model: "claude-haiku-5-5",
      effort: "high",
      maxTurns: 7,
      maxCostUsd: 0.15,
      maxTokens: 16000,
    });
    expect(opts.provider).toBe(provider);
    expect(opts.tools.map((t) => t.definition.name)).toContain("bash");
  });

  it("makes runAgent stop at the --max-cost cap (fake sender, no api call)", async () => {
    const requests: MessagesRequest[] = [];
    const createMessage = async (req: MessagesRequest) => {
      requests.push(req);
      const id = `t${requests.length}`;
      return fakeMessage([toolUse(id, "list_files")], "tool_use", {
        input_tokens: 0,
        output_tokens: 200_000,
      });
    };
    const r = await runAgent(
      agentOptions(args, process.cwd(), providerFrom(createMessage), () => {}),
    );
    expect(r.stopReason).toBe("max_cost");
    expect(exitCodeFor(r.stopReason)).toBe(1);
    expect(requests).toHaveLength(2);
  });
});
