import { cognitiveCycle } from "./cognitive-core.js";

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    // ALFRED VOICE MODEL GATEWAY

    if (!url.pathname.startsWith("/models/")) {
      return env.ASSETS.fetch(request);
    }

    if (!["GET", "HEAD"].includes(request.method)) {
      return new Response("Method not allowed", {
        status: 405
      });
    }

    const path = url.pathname.slice("/models/".length);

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

      const outputHeaders = new Headers(
        response.headers
      );

      outputHeaders.delete("set-cookie");

      if (response.ok) {
        outputHeaders.set(
          "Cache-Control",
          "public, max-age=86400"
        );
      } else {
        outputHeaders.set(
          "Cache-Control",
          "no-store"
        );
      }

      return new Response(response.body, {
        status: response.status,
        headers: outputHeaders
      });

    } catch (error) {
      return new Response(
        JSON.stringify({
          error: "Model download failed",
          detail: error.message
        }),
        {
          status: 502,
          headers: {
            "Content-Type": "application/json"
          }
        }
      );
    }
  },

  // ALFRED AUTONOMOUS COGNITIVE ENGINE

  async scheduled(event, env, ctx) {
    ctx.waitUntil(
      (async () => {
        try {
          console.log(
            "[ALFRED] Cognitive cycle initiated."
          );

          if (!env.AI || !env.MEMORY) {
            throw new Error(
              "Required bindings unavailable."
            );
          }

          const state = await cognitiveCycle(env);

          console.log(
            "[ALFRED] Cognitive cycle completed.",
            {
              cycles: state.cycles,
              lastActive: state.lastActive
            }
          );

        } catch (error) {
          console.error(
            "[ALFRED] Cognitive cycle failed:",
            error.message
          );
        }
      })()
    );
  }
};
