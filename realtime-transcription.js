const MODEL = "scribe_v2_realtime";

export function realtimeTranscription(request, env, url) {
  if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
    return new Response("WebSocket required", { status: 426 });
  }
  if (request.headers.get("Origin") !== url.origin) {
    return new Response("Forbidden", { status: 403 });
  }
  if (!env.ELEVENLABS_API_KEY || !env.DIAGNOSTIC_KEY) {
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
      if (!(data instanceof ArrayBuffer) || !data.byteLength || data.byteLength > 16384 || data.byteLength % 2) {
        close(1003, "Expected PCM audio");
        return;
      }
      if (upstream?.readyState === WebSocket.OPEN) {
        try {
          upstream.send(JSON.stringify({message_type:"input_audio_chunk",audio_base_64:btoa(String.fromCharCode(...new Uint8Array(data))),sample_rate:16000,commit:false}));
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
      const endpoint="https://api.elevenlabs.io/v1/speech-to-text/realtime?model_id="+MODEL+"&audio_format=pcm_16000&commit_strategy=vad&language_code=en&vad_silence_threshold_secs=0.9";
      const response=await fetch(endpoint,{headers:{Upgrade:"websocket","xi-api-key":env.ELEVENLABS_API_KEY}});
      upstream = response.webSocket;
      if (!upstream) {
        console.warn("Alfred Scribe could not open a transcription socket");
        close(1011, "Live transcription is unavailable");
        return;
      }
      upstream.accept();
      if (closed) {
        upstream.close(1000);
        return;
      }

      upstream.addEventListener("message", ({ data: message }) => {
        if(closed)return;
        try{
          const raw=typeof message==="string"?message:new TextDecoder().decode(message);
          const event=JSON.parse(raw);
          if(event.message_type==="session_started")browser.send(JSON.stringify({event:"Ready"}));
          if(event.message_type==="partial_transcript")browser.send(JSON.stringify({event:"Update",text:event.text||""}));
          if(event.message_type==="committed_transcript")browser.send(JSON.stringify({event:"EndOfTurn",text:event.text||""}));
          if(/error|quota_exceeded|auth_error/.test(event.message_type||""))close(1011,"Scribe transcription failed");
        }catch{}
      });
      upstream.addEventListener("close", () => close(1011, "Live transcription disconnected"));
      upstream.addEventListener("error", () => close(1011, "Live transcription disconnected"));
    } catch {
      console.warn("Alfred Scribe handshake failed");
      close(1011, "Live transcription is unavailable");
    }
  });

  return new Response(null, { status: 101, webSocket: client });
}
