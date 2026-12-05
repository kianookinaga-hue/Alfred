const MODEL = "gemini-3.5-transcribe-live";

export function realtimeTranscription(request, env, url) {
  if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
    return new Response("WebSocket required", { status: 426 });
  }
  if (request.headers.get("Origin") !== url.origin) {
    return new Response("Forbidden", { status: 403 });
  }
  if (!env.GEMINI_API_KEY || !env.DIAGNOSTIC_KEY) {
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
          upstream.send(JSON.stringify({realtimeInput:{audio:{mimeType:"audio/pcm;rate=16000",data:btoa(String.fromCharCode(...new Uint8Array(data)))}}}));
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
      const endpoint="https://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent";
      const response=await fetch(endpoint,{headers:{Upgrade:"websocket","x-goog-api-key":env.GEMINI_API_KEY}});
      upstream = response.webSocket;
      if (!upstream) {
        console.warn("Alfred Gemini could not open a transcription socket");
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
          if(event.setupComplete){browser.send(JSON.stringify({event:"Ready"}));return;}
          if(event.error){close(1011,"Gemini transcription failed");return;}
          const c=event.serverContent;
          if(c?.interimInputTranscription?.text)browser.send(JSON.stringify({event:"Update",text:c.interimInputTranscription.text.slice(0,4000)}));
          if(c?.inputTranscription?.text)browser.send(JSON.stringify({event:"EndOfTurn",text:c.inputTranscription.text.slice(0,4000)}));
        }catch{}
      });
      upstream.addEventListener("close", () => close(1011, "Live transcription disconnected"));
      upstream.addEventListener("error", () => close(1011, "Live transcription disconnected"));
      upstream.send(JSON.stringify({setup:{model:"models/"+MODEL,generationConfig:{responseModalities:["TEXT"]},inputAudioTranscription:{mode:"verbatim"}}}));
    } catch {
      console.warn("Alfred Gemini handshake failed");
      close(1011, "Live transcription is unavailable");
    }
  });

  return new Response(null, { status: 101, webSocket: client });
}
