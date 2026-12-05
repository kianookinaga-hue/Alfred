const OPENAI_CHAT_URL = "https://api.openai.com/v1/chat/completions";
const OPENAI_MODEL = "gpt-4.1-mini";

export async function runConversation(env, workersModel, options) {
  const key = env.OPENAI_API_KEY?.trim();
  if (key?.startsWith("sk-")) {
    try {
      return await openAIConversation(key, options);
    } catch (error) {
      console.warn(`Alfred OpenAI fallback: ${Number.isInteger(error.cause) ? "http_" + error.cause : "request_failed"}`);
      if (!env.AI) throw error;
    }
  } else if (key) {
    console.warn("Alfred OpenAI fallback: invalid_key_format");
    if (!env.AI) throw new Error("Invalid OpenAI key format.");
  }

  const result = await env.AI.run(workersModel, options);
  return options.stream ? result : { ...result, model: workersModel };
}

async function openAIConversation(key, options) {
  const response = await fetch(OPENAI_CHAT_URL, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${key}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: OPENAI_MODEL,
      messages: options.messages,
      max_completion_tokens: options.max_tokens,
      temperature: options.temperature,
      stream: options.stream,
      store: false,
    }),
    redirect: "manual",
    signal: AbortSignal.timeout(35000),
  });

  if (!response.ok) {
    await response.body?.cancel();
    throw new Error("OpenAI is unavailable.", { cause: response.status });
  }

  if (!options.stream) {
    const completion = await response.json();
    const reply = completion.choices?.[0]?.message?.content;
    if (typeof reply !== "string" || !reply.trim()) throw new Error("OpenAI returned no reply.");
    return { response: reply, model: OPENAI_MODEL };
  }

  if (!response.body) throw new Error("OpenAI returned no stream.");

  // Keep the existing event format so Batcomputer and Alfred can stream the same replies.
  let pending = "";
  let completed = false;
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
          if (data === "[DONE]") {
            completed = true;
            controller.enqueue("data: [DONE]\n\n");
            continue;
          }
          const delta = JSON.parse(data).choices?.[0]?.delta?.content;
          if (typeof delta === "string" && delta) {
            controller.enqueue(`data: ${JSON.stringify({ response: delta })}\n\n`);
          }
        }
      },
      flush() {
        if (!completed) throw new Error("OpenAI ended the reply early.");
      },
    }))
    .pipeThrough(new TextEncoderStream());
}
