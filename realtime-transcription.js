const FLUX_MODEL = "@cf/deepgram/flux";

export function realtimeTranscription(request, env, url) {
  if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
    return new Response("WebSocket required", { status: 426 });
  }
  if (request.headers.get("Origin") !== url.origin) {
    return new Response("Forbidden", { status: 403 });
  }
  if (!env.AI || !env.DIAGNOSTIC_KEY) {
    return new Response("Live transcription is unavailable", { status: 503 });
  }

  const [client, browser] = Object.values(new WebSocketPair());
  browser.accept();
  browser.binaryType = "arraybuffer";

  let upstream;
  let authenticated = false;
  let closed = false;
  const authTimer = setTimeout(() => close(1008, "Authentication timed out"), 5000);

  function close(code, reason) {
    if (closed) return;
    closed = true;
    clearTimeout(authTimer);
    if (upstream?.readyState === WebSocket.OPEN) upstream.close(1000);
    if (browser.readyState === WebSocket.OPEN) browser.close(code, reason);
  }

  browser.addEventListener("close", () => close(1000, "Microphone closed"));
  browser.addEventListener("error", () => close(1011, "Microphone disconnected"));
  browser.addEventListener("message", async ({ data }) => {
    if (closed) return;
    if (authenticated) {
      if (!(data instanceof ArrayBuffer) || !data.byteLength || data.byteLength > 4096 || data.byteLength % 2) {
        close(1003, "Expected PCM audio");
        return;
      }
      if (upstream?.readyState === WebSocket.OPEN) {
        try {
          upstream.send(data);
        } catch {
          close(1011, "Live transcription disconnected");
        }
      }
      return;
    }

    if (typeof data !== "string" || data !== env.DIAGNOSTIC_KEY) {
      close(1008, "Authentication failed");
      return;
    }
    authenticated = true;
    clearTimeout(authTimer);

    try {
      const response = await env.AI.run(FLUX_MODEL, {
        encoding: "linear16",
        sample_rate: "16000",
        eot_threshold: "0.7",
        eot_timeout_ms: "900",
        keyterm: "Alfred",
      }, { websocket: true });
      upstream = response.webSocket;
      if (!upstream) {
        console.warn("Alfred Flux could not open a transcription socket");
        close(1011, "Live transcription is unavailable");
        return;
      }
      upstream.accept();
      if (closed) {
        upstream.close(1000);
        return;
      }

      upstream.addEventListener("message", ({ data: message }) => {
        if (closed || typeof message !== "string") return;
        let event;
        try {
          event = JSON.parse(message);
        } catch {
          return;
        }
        if (event?.type === "Error") {
          close(1011, "Live transcription failed");
          return;
        }
        if (!["StartOfTurn", "Update", "EndOfTurn"].includes(event?.event)) return;
        const text = typeof event.transcript === "string" ? event.transcript.slice(0, 4000) : "";
        browser.send(JSON.stringify({ event: event.event, text }));
      });
      upstream.addEventListener("close", () => close(1011, "Live transcription disconnected"));
      upstream.addEventListener("error", () => close(1011, "Live transcription disconnected"));
      browser.send(JSON.stringify({ event: "Ready" }));
    } catch {
      console.warn("Alfred Flux handshake failed");
      close(1011, "Live transcription is unavailable");
    }
  });

  return new Response(null, { status: 101, webSocket: client });
}
