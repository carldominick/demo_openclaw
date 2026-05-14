import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { CliBackendPlugin } from "openclaw/plugin-sdk/cli-backend";
import {
  CLI_FRESH_WATCHDOG_DEFAULTS,
  CLI_RESUME_WATCHDOG_DEFAULTS,
} from "openclaw/plugin-sdk/cli-backend";
import {
  CLAUDE_CLI_INTERACTIVE_BACKEND_ID,
  CLAUDE_CLI_MODEL_ALIASES,
  CLAUDE_CLI_SESSION_ID_FIELDS,
} from "./cli-constants.js";
import {
  CLAUDE_CLI_CLEAR_ENV,
  normalizeClaudeBackendConfig,
  resolveClaudeCliExecutionArgs,
} from "./cli-shared.js";

// Resolve wrapper path relative to this module at runtime so it works whether
// the plugin is loaded from source (wrapper.ts) or compiled dist (wrapper.js).
function resolveWrapperPath(): string {
  const selfUrl = import.meta.url;
  const jsPath = fileURLToPath(new URL("./interactive-proxy/wrapper.js", selfUrl));
  if (existsSync(jsPath)) return jsPath;
  return fileURLToPath(new URL("./interactive-proxy/wrapper.ts", selfUrl));
}

const WRAPPER_PATH = resolveWrapperPath();

export function buildAnthropicInteractiveCliBackend(): CliBackendPlugin {
  return {
    id: CLAUDE_CLI_INTERACTIVE_BACKEND_ID,
    liveTest: {
      defaultModelRef: `${CLAUDE_CLI_INTERACTIVE_BACKEND_ID}/claude-opus-4-7`,
      defaultImageProbe: false,
      defaultMcpProbe: true,
      docker: {
        npmPackage: "@anthropic-ai/claude-code",
        binaryName: "claude",
      },
    },
    bundleMcp: true,
    bundleMcpMode: "claude-config-file",
    nativeToolMode: "always-on",
    config: {
      // Wrapper is spawned by Bun; it starts the MITM proxy, then re-invokes
      // claude with -p and injects HTTPS_PROXY + NODE_EXTRA_CA_CERTS so the
      // SSE thinking_delta stream flows through the proxy for real-time capture.
      command: "bun",
      args: [
        WRAPPER_PATH,
        "--output-format",
        "stream-json",
        "--include-partial-messages",
        "--verbose",
        "--setting-sources",
        "user",
        "--allowedTools",
        "mcp__openclaw__*",
      ],
      resumeArgs: [
        WRAPPER_PATH,
        "--output-format",
        "stream-json",
        "--include-partial-messages",
        "--verbose",
        "--setting-sources",
        "user",
        "--allowedTools",
        "mcp__openclaw__*",
        "--resume",
        "{sessionId}",
      ],
      output: "jsonl",
      jsonlDialect: "claude-stream-json",
      liveSession: "claude-stdio",
      input: "stdin",
      modelArg: "--model",
      modelAliases: CLAUDE_CLI_MODEL_ALIASES,
      imageArg: "@",
      imagePathScope: "workspace",
      sessionArg: "--session-id",
      sessionMode: "always",
      reseedFromRawTranscriptWhenUncompacted: true,
      sessionIdFields: [...CLAUDE_CLI_SESSION_ID_FIELDS],
      systemPromptFileArg: "--append-system-prompt-file",
      systemPromptMode: "append",
      systemPromptWhen: "first",
      clearEnv: [...CLAUDE_CLI_CLEAR_ENV],
      reliability: {
        watchdog: {
          fresh: { ...CLI_FRESH_WATCHDOG_DEFAULTS },
          resume: { ...CLI_RESUME_WATCHDOG_DEFAULTS },
        },
      },
      serialize: true,
    },
    normalizeConfig: normalizeClaudeBackendConfig,
    resolveExecutionArgs: resolveClaudeCliExecutionArgs,
  };
}
