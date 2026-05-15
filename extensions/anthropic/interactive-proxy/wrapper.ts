#!/usr/bin/env bun
/**
 * OpenClaw interactive proxy wrapper.
 *
 * Spawned by OpenClaw as the CLI command for the claude-cli-interactive backend.
 * Starts the MITM proxy, then runs claude in interactive (subscription) mode
 * with HTTPS_PROXY + NODE_EXTRA_CA_CERTS so that all SSE events flow through
 * the proxy. Thinking and text deltas are emitted as stream_event JSONL records;
 * a result record is emitted on each end_turn stop.
 *
 * Usage (OpenClaw passes all claude args after the script path):
 *   bun /path/to/wrapper.js [claude args...]
 */
import { spawn } from "node:child_process";
import { ensureCerts } from "./cert-manager.js";
import { startMitmProxy } from "./mitm-server.js";

function extractSessionId(args: string[]): string {
  for (let i = 0; i < args.length - 1; i++) {
    if (args[i] === "--session-id" || args[i] === "--resume") {
      return args[i + 1] ?? "";
    }
  }
  return "";
}

const DEBUG = process.env["OPENCLAW_INTERACTIVE_PROXY_DEBUG"] === "1";

function dbg(...args: unknown[]): void {
  if (DEBUG) process.stderr.write("[openclaw-proxy] " + args.join(" ") + "\n");
}

async function main(): Promise<void> {
  // Args passed by OpenClaw (everything after the wrapper path in argv)
  const claudeArgs = process.argv.slice(2);

  dbg("starting, claude args:", claudeArgs.join(" "));

  let certs;
  try {
    certs = ensureCerts();
    dbg("certs ready:", certs.caPath);
  } catch (e) {
    // Cert generation failed — fall back to running claude directly without proxy
    process.stderr.write(
      `[openclaw-proxy] cert generation failed: ${e instanceof Error ? e.message : String(e)}\n`,
    );
    runClaudeDirect(`cert generation failed: ${e instanceof Error ? e.message : String(e)}`);
    return;
  }

  let proxy;
  try {
    proxy = await startMitmProxy(certs);
  } catch (e) {
    process.stderr.write(
      `[openclaw-proxy] proxy start failed: ${e instanceof Error ? e.message : String(e)}\n`,
    );
    runClaudeDirect(`proxy start failed: ${e instanceof Error ? e.message : String(e)}`);
    return;
  }

  // Always-visible notice so operators know local TLS interception is active.
  // NODE_EXTRA_CA_CERTS is passed only to the spawned claude child process —
  // it does not affect the system CA store or any other process.
  process.stderr.write(
    `[openclaw-proxy] MITM proxy active on 127.0.0.1:${proxy.connectPort}` +
    ` — Anthropic API traffic intercepted locally to capture thinking_delta events\n`,
  );

  // Clean up the proxy on graceful shutdown signals so the loopback ports are released.
  const stopProxy = () => {
    proxy.stop().catch(() => {});
  };
  process.on("SIGTERM", () => {
    stopProxy();
    process.exit(0);
  });
  process.on("SIGINT", () => {
    stopProxy();
    process.exit(0);
  });

  const sessionId = extractSessionId(claudeArgs);

  // Index 0 = thinking block, index 1 = text block — matches Anthropic API layout.
  proxy.onThinking((evt) => {
    if (!evt.thinkingChunk) return;
    const record = {
      type: "stream_event",
      event: {
        type: "content_block_delta",
        index: 0,
        delta: { type: "thinking_delta", thinking: evt.thinkingChunk },
      },
    };
    process.stdout.write(JSON.stringify(record) + "\n");
    dbg("emitted thinking_delta, len:", evt.thinkingChunk.length);
  });

  let assistantText = "";

  proxy.onMessageStart(() => {
    assistantText = "";
  });

  proxy.onText((evt) => {
    assistantText += evt.textChunk;
    const record = {
      type: "stream_event",
      event: {
        type: "content_block_delta",
        index: 1,
        delta: { type: "text_delta", text: evt.textChunk },
      },
    };
    process.stdout.write(JSON.stringify(record) + "\n");
    dbg("emitted text_delta, len:", evt.textChunk.length);
  });

  proxy.onMessageStop(() => {
    const result: Record<string, unknown> = {
      type: "result",
      subtype: "success",
      result: assistantText,
    };
    if (sessionId) result["session_id"] = sessionId;
    process.stdout.write(JSON.stringify(result) + "\n");
    dbg("emitted result, text len:", assistantText.length);
    // Reset for the next turn within this session.
    assistantText = "";
  });

  // Spawn claude
  const claudeEnv: Record<string, string> = {
    ...Object.fromEntries(
      Object.entries(process.env).filter(([, v]) => v !== undefined) as [string, string][],
    ),
    HTTPS_PROXY: `http://127.0.0.1:${proxy.connectPort}`,
    NODE_EXTRA_CA_CERTS: certs.caPath,
  };

  // Run claude in interactive (subscription) mode — stdout is TUI output, ignored here;
  // all assistant content arrives via the MITM proxy's SSE tap above.
  //
  // Prefer the binary path that the parent cli-backend already resolved (passed
  // via env by cli-backend-interactive's normalizeConfig). Falling back to a
  // bare "claude" PATH lookup is unreliable on Windows: spawn without shell
  // only matches via PATHEXT, so a winget-installed claude.exe can shadow the
  // npm install that OpenClaw actually configured, and pass it flags it
  // doesn't recognise (e.g. --effort on older versions).
  const claudeBinary = process.env["OPENCLAW_INTERACTIVE_CLAUDE_BINARY"] || "claude";
  dbg("spawning claude binary:", claudeBinary);
  const claude = spawn(claudeBinary, claudeArgs, {
    env: claudeEnv,
    stdio: ["inherit", "ignore", "inherit"],
  });

  claude.on("error", (err) => {
    process.stderr.write(`[openclaw-proxy] failed to spawn claude: ${err.message}\n`);
    proxy.stop().catch(() => {});
    process.exit(1);
  });

  claude.on("exit", (code, signal) => {
    proxy.stop().catch(() => {});
    dbg("claude exited, code:", code, "signal:", signal);
    process.exit(code ?? (signal ? 1 : 0));
  });
}

function runClaudeDirect(reason: string): void {
  // Interactive-mode claude produces TUI output on stdout, not JSONL.
  // Emit a structured error record so OpenClaw's JSONL parser gets a
  // parseable response rather than raw terminal output.
  process.stdout.write(
    JSON.stringify({
      type: "result",
      subtype: "error",
      result: "",
      error: `claude-cli-interactive proxy unavailable (${reason}); switch to the claude-cli backend for unintercepted usage`,
    }) + "\n",
  );
  process.exit(1);
}

main().catch((e) => {
  process.stderr.write(`[openclaw-proxy] fatal: ${e instanceof Error ? e.message : String(e)}\n`);
  process.exit(1);
});
