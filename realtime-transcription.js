const MODEL = "scribe_v2_realtime";
export function realtimeEndpoint(){
 const url=new URL("https://api.elevenlabs.io/v1/speech-to-text/realtime");
 const options={model_id:MODEL,audio_format:"pcm_16000",commit_strategy:"vad",language_code:"en",vad_silence_threshold_secs:"0.9",no_verbatim:"false"};
 for(const [k,v] of Object.entries(options))url.searchParams.set(k,v);
 for(const term of ["Alfred","Batcomputer","BatVision","Honolulu Project"])url.searchParams.append("keyterms",term);
 return url.toString();
}
export function transcriptionFailure(type) {
 const permanent={
   auth_error:"ElevenLabs rejected the transcription API key.",
   quota_exceeded:"ElevenLabs transcription quota has been reached.",
   unaccepted_terms:"Accept the Scribe terms in your ElevenLabs dashboard.",
   invalid_request:"ElevenLabs rejected the microphone configuration.",
   input_error:"The transcription service rejected the audio format.",
   chunk_size_exceeded:"The transcription audio chunk is too large."
 };
 if(permanent[type])return {event:"Error",message:permanent[type],retryable:false};
 if(["rate_limited","resource_exhausted","queue_overflow","transcriber_error","error","commit_throttled","session_time_limit_exceeded","insufficient_audio_activity"].includes(type))
   return {event:"Error",message:"Live transcription interrupted. Reconnecting…",retryable:true};
 return null;
}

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
      const endpoint=realtimeEndpoint();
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
          const failure=transcriptionFailure(event.message_type==="error"&&typeof event.error==="string"?event.error:event.message_type);
          if(failure){browser.send(JSON.stringify(failure));close(failure.retryable?1011:4001,"Scribe transcription failed");}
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

