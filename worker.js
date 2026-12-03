import { cognitiveCycle } from "./cognitive-core.js";
import { think, streamThink } from "./brain.js";

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    // ALFRED API

    if (url.pathname.startsWith("/api/")) {
      const headers = {
        "Cache-Control": "no-store"
      };

      if (request.method !== "POST") {
        return Response.json({
          error: "Method not allowed"
        }, {
          status: 405,
          headers
        });
      }

      const authorization =
        request.headers.get("Authorization");

      if (
        !env.DIAGNOSTIC_KEY ||
        authorization !==
          `Bearer ${env.DIAGNOSTIC_KEY}`
      ) {
        return Response.json({
          error: "Unauthorized"
        }, {
          status: 401,
          headers
        });
      }

      try {

        if (url.pathname === "/api/voice") {
          if (!env.ELEVENLABS_API_KEY) return Response.json({error:"ElevenLabs key missing"},{status:503,headers});
          const body=await request.json();
          if(typeof body.text!=="string"||!body.text.trim()||body.text.length>2000) return Response.json({error:"Invalid text"},{status:400,headers});
          const auth={"xi-api-key":env.ELEVENLABS_API_KEY};
          let voice=env.ELEVENLABS_VOICE_ID;
          if(!voice){
            const list=await fetch("https://api.elevenlabs.io/v2/voices?search=Alfred&page_size=100",{headers:auth,redirect:"manual"});
            if(!list.ok)return Response.json({error:"ElevenLabs voice lookup HTTP "+list.status},{status:502,headers});
            const matches=((await list.json()).voices||[]).filter(v=>v.name.toLowerCase()==="alfred");
            if(matches.length!==1)return Response.json({error:"Set ELEVENLABS_VOICE_ID to your Alfred voice ID"},{status:503,headers});
            voice=matches[0].voice_id;
          }
          const upstream=await fetch("https://api.elevenlabs.io/v1/text-to-speech/"+encodeURIComponent(voice)+"?output_format=mp3_44100_128",{method:"POST",headers:{...auth,"Content-Type":"application/json","Accept":"audio/mpeg"},body:JSON.stringify({text:body.text,model_id:"eleven_flash_v2_5"}),redirect:"manual",signal:AbortSignal.timeout(60000)});
          if(!upstream.ok||!upstream.headers.get("Content-Type")?.includes("audio/"))return Response.json({error:"ElevenLabs speech HTTP "+upstream.status},{status:502,headers});
          return new Response(upstream.body,{headers:{...headers,"Content-Type":"audio/mpeg","Cache-Control":"no-store"}});
        }

        // CONVERSATIONAL INTELLIGENCE

        if (url.pathname === "/api/chat" || url.pathname === "/api/chat-stream") {
          const body = await request.json();

          if (
            typeof body.message !== "string" ||
            !body.message.trim() ||
            body.message.length > 4000
          ) {
            return Response.json({
              error: "Invalid message"
            }, {
              status: 400,
              headers
            });
          }

          if(url.pathname === "/api/chat-stream") return new Response(await streamThink(body.message.trim(),env),{headers:{...headers,"Content-Type":"application/x-ndjson"}});
          const result = await think(
            body.message,
            env
          );

          return Response.json(result, {
            headers
          });
        }

        // MANUAL COGNITIVE DIAGNOSTIC

        if (url.pathname === "/api/diagnostic") {
          const state = await cognitiveCycle(env);

          return Response.json({
            status: "operational",
            intelligence: "online",
            memory: "online",
            cycles: state.cycles,
            lastActive: state.timestamp,
            reflection: state.observation
          }, {
            headers
          });
        }

        if (url.pathname === "/api/memory") {
          const history = await env.MEMORY.get("alfred-conversations", "json");
          return Response.json({history: Array.isArray(history) ? history : []}, {headers});
        }
        if (url.pathname === "/api/reflections") {
          const state = await env.MEMORY.get("alfred-state", "json");
          return Response.json({observations: state?.observations || []}, {headers});
        }
        // SYSTEM STATUS

        if (url.pathname === "/api/status") {
          const state = await env.MEMORY.get(
            "alfred-state", "json"
          );

          return Response.json({
            assistant: "Alfred",
            server: "online",
            aiBinding: Boolean(env.AI),
            memoryBinding: Boolean(env.MEMORY),
            cycles: state?.cycles || 0,
            lastActive: state?.lastCycle || null
          }, {
            headers
          });
        }

        return Response.json({
          error: "Unknown endpoint"
        }, {
          status: 404,
          headers
        });

      } catch (error) {
        console.error(
          "[ALFRED] API failure:",
          error.message
        );

        return Response.json({
          status: "failed",
          error: error.message
        }, {
          status: 500,
          headers
        });
      }
    }

    // EXISTING APPLICATION

    if (!url.pathname.startsWith("/models/")) {
      return env.ASSETS.fetch(request);
    }

    // VOICE MODEL GATEWAY

    if (!["GET", "HEAD"].includes(request.method)) {
      return new Response("Method not allowed", {
        status: 405
      });
    }

    const path =
      url.pathname.slice("/models/".length);

    if (
      !path ||
      !/^[a-zA-Z0-9_./-]+$/.test(path) ||
      path.split("/").includes("..")
    ) {
      return new Response("Invalid model path", {
        status: 400
      });
    }

    const upstream =
      "https://huggingface.co/spaces/" +
      "KevinAHM/pocket-tts-web/resolve/main/" +
      path;

    try {
      const headers = new Headers();

      if (request.headers.has("Range")) {
        headers.set(
          "Range",
          request.headers.get("Range")
        );
      }

      const response = await fetch(upstream, {
        method: request.method,
        headers,
        redirect: "follow"
      });

      const outputHeaders =
        new Headers(response.headers);

      outputHeaders.delete("set-cookie");

      outputHeaders.set(
        "Cache-Control",
        response.ok
          ? "public, max-age=86400"
          : "no-store"
      );

      return new Response(response.body, {
        status: response.status,
        headers: outputHeaders
      });

    } catch (error) {
      return Response.json({
        error: "Model download failed",
        detail: error.message
      }, {
        status: 502
      });
    }
  },

  // BACKGROUND INTELLIGENCE

  async scheduled(event, env, ctx) {
    ctx.waitUntil(
      (async () => {
        try {
          console.log(
            "[ALFRED] Cognitive cycle started"
          );

          const state = await cognitiveCycle(env);

          console.log(
            "[ALFRED] Cognitive cycle completed",
            state.cycles
          );

        } catch (error) {
          console.error(
            "[ALFRED] Cognitive failure:",
            error.message
          );

          throw error;
        }
      })()
    );
  }
};
