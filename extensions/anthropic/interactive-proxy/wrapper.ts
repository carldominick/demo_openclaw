#!/usr/bin/env bun
/**
 * OpenClaw interactive proxy wrapper.
 *
 * Spawned by OpenClaw as the CLI command for the claude-cli-interactive backend.
 * Starts the MITM proxy, runs claude with -p, and interleaves synthetic
 * stream_event thinking_delta records so the reasoning lane receives the
 * plaintext thinking content that claude.exe would otherwise encrypt.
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
  } catch (e) {
    process.stderr.write(
      `[openclaw-proxy] proxy start failed: ${e instanceof Error ? e.message : String(e)}\n`,
    );
    runClaudeDirect(claudeArgs);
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

  // Emit each thinking chunk immediately as a stream_event record so the
  // reasoning bridge (cli-output.ts) can process thinking_delta events the
  // same way it handles them from native claude stream-json output.
  // Index 0 matches the Anthropic API's thinking block placement.
  proxy.onThinking((evt) => {
    if (!evt.thinkingChunk) return;
    const event = {
      type: "stream_event",
      event: {
        type: "content_block_delta",
        index: 0,
        delta: {
          type: "thinking_delta",
          thinking: evt.thinkingChunk,
        },
      },
    };
    process.stdout.write(JSON.stringify(event) + "\n");
    dbg("emitted thinking_delta, len:", evt.thinkingChunk.length);
  });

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
