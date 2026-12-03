import { cognitiveCycle } from "./cognitive-core.js";

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    // ALFRED DIAGNOSTIC ENDPOINT

    if (url.pathname === "/api/diagnostic") {
      if (request.method !== "POST") {
        return new Response("Method not allowed", {
          status: 405
        });
      }

      const authorization =
        request.headers.get("Authorization");

      if (
        !env.DIAGNOSTIC_KEY ||
        authorization !==
          `Bearer ${env.DIAGNOSTIC_KEY}`
      ) {
        return new Response("Unauthorized", {
          status: 401
        });
      }

      try {
        const state = await cognitiveCycle(env);

        return Response.json({
          status: "operational",
          intelligence: "online",
          memory: "online",
          cycles: state.cycles,
          lastActive: state.lastActive,
          reflection:
            state.observations.at(-1)
        });

      } catch (error) {
        return Response.json({
          status: "failed",
          error: error.message
        }, {
          status: 500
        });
      }
    }

    // VOICE MODEL GATEWAY

    if (!url.pathname.startsWith("/models/")) {
      return env.ASSETS.fetch(request);
    }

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

  // BACKGROUND COGNITIVE ENGINE

  async scheduled(event, env, ctx) {
    ctx.waitUntil(
      (async () => {
        try {
          console.log(
            "[ALFRED] Cognitive cycle initiated"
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
