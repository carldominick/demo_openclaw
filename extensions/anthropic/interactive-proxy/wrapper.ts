#!/usr/bin/env bun
/**
 * OpenClaw interactive proxy wrapper.
 *
 * Spawned by OpenClaw as the CLI command for the claude-cli-interactive backend.
 * Starts the MITM proxy, runs claude with -p but without the Agent SDK credit
 * path, and interleaves thinking_delta events as synthetic partial assistant
 * messages so the reasoning lane receives streaming thinking content.
 *
 * Usage (OpenClaw passes all claude args after the script path):
 *   bun /path/to/wrapper.js [claude -p args...]
 */
import { spawn } from "node:child_process";
import { ensureCerts } from "./cert-manager.js";
import { startMitmProxy } from "./mitm-server.js";

const DEBUG = process.env["OPENCLAW_INTERACTIVE_PROXY_DEBUG"] === "1";

function dbg(...args: unknown[]): void {
  if (DEBUG) process.stderr.write("[openclaw-proxy] " + args.join(" ") + "\n");
}

async function main(): Promise<void> {
  // Args passed by OpenClaw (everything after the wrapper path in argv)
  const claudeArgs = process.argv.slice(2);

  // Add -p if not already present (OpenClaw may or may not include it)
  if (!claudeArgs.includes("-p")) {
    claudeArgs.unshift("-p");
  }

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
    runClaudeDirect(claudeArgs);
    return;
  }

  let proxy;
  try {
    proxy = await startMitmProxy(certs);
    dbg("proxy up, CONNECT port:", proxy.connectPort);
  } catch (e) {
    process.stderr.write(
      `[openclaw-proxy] proxy start failed: ${e instanceof Error ? e.message : String(e)}\n`,
    );
    runClaudeDirect(claudeArgs);
    return;
  }

  // State accumulated from the proxy SSE tap
  let pendingThinking: Array<{ messageId: string; model: string; text: string }> = [];
  let currentMessageId = "";
  let currentModel = "";
  let currentSessionId = "";
  let initEmitted = false;

  proxy.onThinking((evt) => {
    if (!currentMessageId && evt.messageId) currentMessageId = evt.messageId;
    if (!currentModel && evt.model) currentModel = evt.model;

    pendingThinking.push({
      messageId: evt.messageId || currentMessageId,
      model: evt.model || currentModel,
      text: evt.thinkingChunk,
    });
    dbg("thinking chunk len:", evt.thinkingChunk.length);
    maybeFlushThinking();
  });

  let accumulatedThinking = "";

  function maybeFlushThinking(): void {
    if (pendingThinking.length === 0) return;
    // We need at least the message ID before emitting — buffer until first JSONL arrives
    const msgId = pendingThinking[0]?.messageId || currentMessageId;
    if (!msgId) return;

    for (const chunk of pendingThinking) {
      accumulatedThinking += chunk.text;
    }
    pendingThinking = [];

    const model = currentModel || "claude-cli";
    const partial = {
      type: "assistant",
      message: {
        id: msgId,
        type: "message",
        role: "assistant",
        model,
        content: [
          {
            type: "thinking",
            thinking: accumulatedThinking,
          },
        ],
        stop_reason: null,
        stop_sequence: null,
        usage: null,
      },
      is_partial: true,
      session_id: currentSessionId,
    };
    process.stdout.write(JSON.stringify(partial) + "\n");
    dbg("emitted thinking partial, accumulated len:", accumulatedThinking.length);
  }

  function resetThinkingState(): void {
    accumulatedThinking = "";
    pendingThinking = [];
    currentMessageId = "";
    currentModel = "";
  }

  // Spawn claude
  const claudeEnv: Record<string, string> = {
    ...Object.fromEntries(
      Object.entries(process.env).filter(([, v]) => v !== undefined) as [string, string][],
    ),
    HTTPS_PROXY: `http://127.0.0.1:${proxy.connectPort}`,
    NODE_EXTRA_CA_CERTS: certs.caPath,
  };

  const claude = spawn("claude", claudeArgs, {
    env: claudeEnv,
    stdio: ["inherit", "pipe", "inherit"],
  });

  let lineBuf = "";

  claude.stdout?.on("data", (chunk: Buffer) => {
    lineBuf += chunk.toString("utf8");
    const lines = lineBuf.split("\n");
    lineBuf = lines.pop() ?? "";

    for (const line of lines) {
      if (!line.trim()) {
        process.stdout.write("\n");
        continue;
      }

      // Parse JSONL line to extract state we need for thinking partials
      try {
        const event = JSON.parse(line) as Record<string, unknown>;
        if (event["type"] === "system" && typeof event["session_id"] === "string") {
          currentSessionId = event["session_id"];
          initEmitted = true;
          // Now we have session ID — flush any buffered thinking
          maybeFlushThinking();
        }
        if (event["type"] === "assistant") {
          const msg = event["message"] as Record<string, unknown> | undefined;
          if (msg && typeof msg["id"] === "string" && !currentMessageId) {
            currentMessageId = msg["id"];
            currentModel = typeof msg["model"] === "string" ? msg["model"] : currentModel;
          }
          // After a full assistant message, reset thinking accumulator for next turn
          if (!event["is_partial"]) {
            resetThinkingState();
          }
        }
      } catch {
        // non-JSON line — pass through as-is
      }

      process.stdout.write(line + "\n");
    }
  });

  claude.on("error", (err) => {
    process.stderr.write(`[openclaw-proxy] failed to spawn claude: ${err.message}\n`);
    proxy.stop().catch(() => {});
    process.exit(1);
  });

  claude.on("exit", (code, signal) => {
    // Flush any remaining line buffer
    if (lineBuf.trim()) process.stdout.write(lineBuf + "\n");

    proxy.stop().catch(() => {});
    dbg("claude exited, code:", code, "signal:", signal);
    process.exit(code ?? (signal ? 1 : 0));
  });
}

function runClaudeDirect(args: string[]): void {
  const claude = spawn("claude", args, { stdio: "inherit" });
  claude.on("exit", (code) => process.exit(code ?? 1));
}

main().catch((e) => {
  process.stderr.write(`[openclaw-proxy] fatal: ${e instanceof Error ? e.message : String(e)}\n`);
  process.exit(1);
});
