import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { CliBackendPlugin } from "openclaw/plugin-sdk/cli-backend";
import {
  CLI_FRESH_WATCHDOG_DEFAULTS,
  CLI_RESUME_WATCHDOG_DEFAULTS,
} from "openclaw/plugin-sdk/cli-backend";
import {
  CLAUDE_CLI_BACKEND_ID,
  CLAUDE_CLI_INTERACTIVE_BACKEND_ID,
  CLAUDE_CLI_MODEL_ALIASES,
  CLAUDE_CLI_SESSION_ID_FIELDS,
} from "./cli-constants.js";
import {
  CLAUDE_CLI_CLEAR_ENV,
  normalizeClaudeBackendConfig,
  resolveClaudeCliExecutionArgs,
} from "./cli-shared.js";

// Args from claude-cli's `-p` (headless) dialect that don't apply when claude
// runs interactively. Stripped from inherited user overrides so users can keep
// a single `agents.defaults.cliBackends.claude-cli` block and still get sane
// behaviour on the interactive variant.
const P_MODE_FLAGS_NO_VALUE = new Set(["-p", "--include-partial-messages"]);
const P_MODE_FLAGS_WITH_VALUE = new Set(["--output-format"]);

function stripPModeArgs(args: readonly string[]): string[] {
  const result: string[] = [];
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i] ?? "";
    if (P_MODE_FLAGS_NO_VALUE.has(arg)) continue;
    if (P_MODE_FLAGS_WITH_VALUE.has(arg)) {
      i += 1; // skip the value too
      continue;
    }
    let skipped = false;
    for (const flag of P_MODE_FLAGS_WITH_VALUE) {
      if (arg.startsWith(`${flag}=`)) {
        skipped = true;
        break;
      }
    }
    if (skipped) continue;
    result.push(arg);
  }
  return result;
}

// Filter inherited claude-cli args for use here: drop -p-mode flags and prepend
// WRAPPER_PATH so `bun` always receives the wrapper script as its first arg
// (the merge REPLACES args wholesale, so the inherited list must be complete).
function makeInheritFilter(wrapperPath: string): (args: readonly string[]) => string[] {
  return (args) => [wrapperPath, ...stripPModeArgs(args)];
}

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
      // Wrapper is spawned by Bun; it starts the MITM proxy, then runs claude
      // in interactive (subscription) mode with HTTPS_PROXY + NODE_EXTRA_CA_CERTS
      // so that thinking_delta and text_delta events flow through the proxy for
      // real-time capture. No -p flag — subscription billing path only.
      command: "bun",
      args: [
        WRAPPER_PATH,
        "--verbose",
        "--setting-sources",
        "user",
        "--allowedTools",
        "mcp__openclaw__*",
      ],
      resumeArgs: [
        WRAPPER_PATH,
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
    // After mergeBackendConfig spreads the inherited claude-cli override on top
    // of our base, `merged.command` becomes the inherited claude binary path
    // (e.g. an absolute path to claude.exe). We need:
    //   1. `command` forced back to "bun" so the wrapper actually runs as a
    //      script (otherwise claude.exe would be spawned with WRAPPER_PATH as
    //      a positional prompt and the MITM proxy never starts).
    //   2. The inherited claude binary path stashed on env so wrapper.ts can
    //      spawn that exact binary, bypassing PATH lookups that can shadow it
    //      with a different claude install (e.g. winget vs npm on Windows).
    normalizeConfig: (merged, context) => {
      const inheritedClaudeBinary = merged.command;
      const normalized = normalizeClaudeBackendConfig(merged, context);
      return {
        ...normalized,
        command: "bun",
        env: {
          ...normalized.env,
          OPENCLAW_INTERACTIVE_CLAUDE_BINARY: inheritedClaudeBinary,
        },
      };
    },
    resolveExecutionArgs: resolveClaudeCliExecutionArgs,
    inheritUserConfigFrom: {
      backendId: CLAUDE_CLI_BACKEND_ID,
      filterArgs: makeInheritFilter(WRAPPER_PATH),
    },
  };
}
