/**
 * Two-stage MITM proxy for intercepting Claude CLI's API stream.
 *
 * Stage 1 — HTTP CONNECT proxy: receives CONNECT api.anthropic.com:443 from
 * claude.exe (via HTTPS_PROXY env var) and redirects the tunnel to Stage 2.
 *
 * Stage 2 — Bun TLS server: terminates TLS using our CA-signed leaf cert
 * (trusted by claude via NODE_EXTRA_CA_CERTS), reads plaintext SSE, fires
 * thinking/text/stop events to registered handlers, then forwards the
 * unmodified stream upstream.
 *
 * Non-api.anthropic.com CONNECT tunnels (statsig, datadog etc) are passed
 * through to their real destinations unchanged.
 */
import net from "node:net";
import type { CertPaths } from "./cert-manager.js";

export type ProxyThinkingEvent = {
  messageId: string;
  model: string;
  thinkingChunk: string;
};

export type ProxyTextEvent = {
  messageId: string;
  model: string;
  textChunk: string;
};

export type MitmProxyHandle = {
  connectPort: number;
  onThinking: (handler: (evt: ProxyThinkingEvent) => void) => void;
  onText: (handler: (evt: ProxyTextEvent) => void) => void;
  onMessageStart: (handler: () => void) => void;
  onMessageStop: (handler: () => void) => void;
  stop: () => Promise<void>;
};

const UPSTREAM_HOST = "api.anthropic.com";
const UPSTREAM_PORT = 443;

export async function startMitmProxy(certs: CertPaths): Promise<MitmProxyHandle> {
  const thinkingHandlers: Array<(evt: ProxyThinkingEvent) => void> = [];
  const textHandlers: Array<(evt: ProxyTextEvent) => void> = [];
  const messageStartHandlers: Array<() => void> = [];
  const messageStopHandlers: Array<() => void> = [];

  function emitThinking(evt: ProxyThinkingEvent): void {
    for (const h of thinkingHandlers) h(evt);
  }

  function emitText(evt: ProxyTextEvent): void {
    for (const h of textHandlers) h(evt);
  }

  function emitMessageStart(): void {
    for (const h of messageStartHandlers) h();
  }

  function emitMessageStop(): void {
    for (const h of messageStopHandlers) h();
  }

  // Stage 2 — Bun TLS server (decrypts, taps SSE, forwards upstream)
  const tlsPort = await findFreePort(17082);

  const tlsServer = Bun.serve({
    port: tlsPort,
    hostname: "127.0.0.1",
    tls: {
      key: Bun.file(certs.leafKeyPath),
      cert: Bun.file(certs.leafCertPath),
    },
    async fetch(req) {
      const url = new URL(req.url);
      const upstreamUrl = `https://${UPSTREAM_HOST}${url.pathname}${url.search}`;

      const headers = new Headers(req.headers);
      headers.set("host", UPSTREAM_HOST);
      headers.set("accept-encoding", "identity"); // keep plaintext for tapping
      for (const hop of ["connection", "keep-alive", "proxy-connection", "upgrade", "te", "trailer", "transfer-encoding"]) {
        headers.delete(hop);
      }

      let upstream: Response;
      try {
        upstream = await fetch(new Request(upstreamUrl, {
          method: req.method,
          headers,
          body: req.method !== "GET" && req.method !== "HEAD" ? req.body : undefined,
        }));
      } catch (e) {
        return new Response("Bad Gateway", { status: 502 });
      }

      const contentType = upstream.headers.get("content-type") ?? "";
      const isSSE = contentType.includes("text/event-stream");
      const isMessagesEndpoint = url.pathname === "/v1/messages" || url.pathname.startsWith("/v1/messages?");
      const status = upstream.status;

      const respHeaders = new Headers(upstream.headers);
      for (const hop of ["connection", "keep-alive", "transfer-encoding", "trailer"]) {
        respHeaders.delete(hop);
      }

      if (!isSSE || !upstream.body || !isMessagesEndpoint) {
        return new Response(upstream.body, { status, headers: respHeaders });
      }

      // SSE stream from /v1/messages: tap events and pass through unchanged
      const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>();
      const writer = writable.getWriter();
      const reader = upstream.body.getReader();
      const decoder = new TextDecoder();

      let textBuf = "";
      let currentMessageId = "";
      let currentModel = "";
      let currentStopReason = "";

      (async () => {
        try {
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            await writer.write(value);

            textBuf += decoder.decode(value, { stream: true });
            const lines = textBuf.split("\n");
            textBuf = lines.pop() ?? "";

            for (const line of lines) {
              if (!line.startsWith("data: ")) continue;
              const raw = line.slice(6).trim();
              if (raw === "[DONE]") continue;
              try {
                const evt = JSON.parse(raw);
                if (evt.type === "message_start" && evt.message) {
                  currentMessageId = evt.message.id ?? "";
                  currentModel = evt.message.model ?? "";
                  currentStopReason = "";
                  emitMessageStart();
                } else if (evt.type === "content_block_delta") {
                  const d = evt.delta;
                  if (d?.type === "thinking_delta" && typeof d.thinking === "string" && d.thinking.length > 0) {
                    emitThinking({ messageId: currentMessageId, model: currentModel, thinkingChunk: d.thinking });
                  } else if (d?.type === "text_delta" && typeof d.text === "string" && d.text.length > 0) {
                    emitText({ messageId: currentMessageId, model: currentModel, textChunk: d.text });
                  }
                } else if (evt.type === "message_delta" && typeof evt.delta?.stop_reason === "string") {
                  currentStopReason = evt.delta.stop_reason;
                } else if (evt.type === "message_stop" && currentStopReason === "end_turn") {
                  emitMessageStop();
                }
              } catch {
                // malformed SSE line — ignore
              }
            }
          }
        } finally {
          await reader.cancel().catch(() => {});
          await writer.close().catch(() => {});
        }
      })();

      return new Response(readable, { status, headers: respHeaders });
    },
  });

  // Stage 1 — HTTP CONNECT proxy
  const connectPort = await findFreePort(17081);

  const connectServer = net.createServer((client) => {
    let headerBuf = Buffer.alloc(0);
    let tunneled = false;

    const onData = (chunk: Buffer) => {
      if (tunneled) return;
      headerBuf = Buffer.concat([headerBuf, chunk]);
      const str = headerBuf.toString("latin1");
      const headEnd = str.indexOf("\r\n\r\n");
      if (headEnd === -1) return;

      client.removeListener("data", onData);

      const firstLine = str.split("\r\n")[0] ?? "";
      const target = firstLine.split(" ")[1] ?? "";
      const [host, portStr] = target.split(":");
      const targetPort = parseInt(portStr, 10) || 443;

      const isApiHost = host === UPSTREAM_HOST;
      const destHost = isApiHost ? "127.0.0.1" : host;
      const destPort = isApiHost ? tlsPort : targetPort;

      const upstreamSocket = net.connect(destPort, destHost, () => {
        client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
        tunneled = true;

        const leftover = headerBuf.slice(headEnd + 4);
        if (leftover.length > 0) upstreamSocket.write(leftover);

        client.pipe(upstreamSocket);
        upstreamSocket.pipe(client);
      });

      upstreamSocket.on("error", () => client.destroy());
      client.on("error", () => upstreamSocket.destroy());
    };

    client.on("data", onData);
    client.on("error", () => {});
  });

  await new Promise<void>((resolve, reject) => {
    connectServer.listen(connectPort, "127.0.0.1", () => resolve());
    connectServer.on("error", reject);
  });

  return {
    connectPort,
    onThinking(handler) {
      thinkingHandlers.push(handler);
    },
    onText(handler) {
      textHandlers.push(handler);
    },
    onMessageStart(handler) {
      messageStartHandlers.push(handler);
    },
    onMessageStop(handler) {
      messageStopHandlers.push(handler);
    },
    async stop() {
      tlsServer.stop(true);
      await new Promise<void>((resolve) => connectServer.close(() => resolve()));
    },
  };
}

async function findFreePort(preferred: number): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.listen(preferred, "127.0.0.1", () => {
      const addr = server.address();
      const port = typeof addr === "object" && addr ? addr.port : preferred;
      server.close(() => resolve(port));
    });
    server.on("error", () => {
      // preferred port taken — let OS pick
      const fallback = net.createServer();
      fallback.listen(0, "127.0.0.1", () => {
        const addr = fallback.address();
        const port = typeof addr === "object" && addr ? addr.port : preferred + 1;
        fallback.close(() => resolve(port));
      });
      fallback.on("error", reject);
    });
  });
}
