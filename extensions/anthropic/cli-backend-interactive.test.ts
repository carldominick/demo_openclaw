import { describe, expect, it } from "vitest";
import { buildAnthropicInteractiveCliBackend } from "./cli-backend-interactive.js";

describe("buildAnthropicInteractiveCliBackend.normalizeConfig", () => {
  const backend = buildAnthropicInteractiveCliBackend();
  const baseConfig = backend.config;

  it("forces command back to bun after the inherited claude path takes over via shallow merge", () => {
    const inherited = "C:\\Users\\test\\node_modules\\@anthropic-ai\\claude-code\\bin\\claude.exe";
    const merged = { ...baseConfig, command: inherited };
    const result = backend.normalizeConfig!(merged);
    expect(result.command).toBe("bun");
  });

  it("stashes the inherited claude binary path on env for wrapper.ts to consume", () => {
    const inherited = "/usr/local/bin/claude";
    const merged = { ...baseConfig, command: inherited };
    const result = backend.normalizeConfig!(merged);
    expect(result.env?.OPENCLAW_INTERACTIVE_CLAUDE_BINARY).toBe(inherited);
  });

  it("preserves other env entries from the inherited config", () => {
    const merged = {
      ...baseConfig,
      command: "/usr/local/bin/claude",
      env: { CUSTOM_VAR: "value" },
    };
    const result = backend.normalizeConfig!(merged);
    expect(result.env?.CUSTOM_VAR).toBe("value");
    expect(result.env?.OPENCLAW_INTERACTIVE_CLAUDE_BINARY).toBe("/usr/local/bin/claude");
  });
});
