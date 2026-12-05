const GEMINI_MODELS_URL = "https://generativelanguage.googleapis.com/v1beta/models";
const GEMINI_MODEL = "gemini-3.5-flash-lite";

export async function runConversation(env, workersModel, options) {
  const key = env.GEMINI_API_KEY?.trim();
  if (key) {
    try {
      return await geminiConversation(key, options);
    } catch (error) {
      console.warn(`Alfred Gemini fallback: ${Number.isInteger(error.cause) ? "http_" + error.cause : "request_failed"}`);
      if (!env.AI) throw error;
    }
  }

  const result = await env.AI.run(workersModel, options);
  return options.stream ? result : { ...result, model: workersModel };
}

function replyText(candidate) {
  return (candidate?.content?.parts ?? [])
    .filter(part => !part.thought && typeof part.text === "string")
    .map(part => part.text)
    .join("");
}

async function geminiConversation(key, { messages, max_tokens, temperature, stream }) {
  const method = stream ? "streamGenerateContent?alt=sse" : "generateContent";
  const system = messages.filter(message => message.role === "system");
  const conversation = messages.filter(message => ["user", "assistant"].includes(message.role));
  const response = await fetch(`${GEMINI_MODELS_URL}/${GEMINI_MODEL}:${method}`, {
    method: "POST",
    headers: {
      "x-goog-api-key": key,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      systemInstruction: {
        parts: system.map(message => ({ text: message.content })),
      },
      contents: conversation.map(message => ({
        role: message.role === "assistant" ? "model" : "user",
        parts: [{ text: message.content }],
      })),
      generationConfig: {
        maxOutputTokens: max_tokens,
        temperature,
        thinkingConfig: { thinkingLevel: "minimal" },
      },
    }),
    redirect: "manual",
    signal: AbortSignal.timeout(35000),
  });

  if (!response.ok) {
    await response.body?.cancel();
    throw new Error("Gemini is unavailable.", { cause: response.status });
  }

  if (!stream) {
    const completion = await response.json();
    const reply = replyText(completion.candidates?.[0]);
    if (!reply.trim()) throw new Error("Gemini returned no reply.");
    return { response: reply, model: GEMINI_MODEL };
  }

  if (!response.body) throw new Error("Gemini returned no stream.");

  // Convert Gemini events to the format already consumed by Alfred and Batcomputer.
  let pending = "";
  let finishReason;
  let hasReply = false;
  return response.body
    .pipeThrough(new TextDecoderStream())
    .pipeThrough(new TransformStream({
      transform(chunk, controller) {
        pending += chunk;
        const lines = pending.split("\n");
        pending = lines.pop();
        for (const line of lines) {
          if (!line.startsWith("data:")) continue;
          const data = line.slice(5).trim();
          if (!data || data === "[DONE]") continue;

          const candidate = JSON.parse(data).candidates?.[0];
          if (candidate?.finishReason) finishReason = candidate.finishReason;
          const delta = replyText(candidate);
          if (delta) {
            hasReply = true;
            controller.enqueue(`data: ${JSON.stringify({ response: delta })}\n\n`);
          }
        }
      },
      flush(controller) {
        if (!hasReply || !["STOP", "MAX_TOKENS"].includes(finishReason)) {
          throw new Error("Gemini ended the reply early.");
        }
        controller.enqueue("data: [DONE]\n\n");
      },
    }))
    .pipeThrough(new TextEncoderStream());
}
