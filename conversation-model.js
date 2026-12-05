const OPENAI_CHAT_URL = "https://api.openai.com/v1/chat/completions";
const OPENAI_MODEL = "gpt-4.1-mini";

export function conversationModel(env, workersModel) {
  return env.OPENAI_API_KEY ? OPENAI_MODEL : workersModel;
}

export async function runConversation(env, workersModel, options) {
  if (!env.OPENAI_API_KEY) {
    return env.AI.run(workersModel, options);
  }

  const response = await fetch(OPENAI_CHAT_URL, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${env.OPENAI_API_KEY}`,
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
    redirect: "error",
    signal: AbortSignal.timeout(35000),
  });

  if (!response.ok) {
    console.warn("Alfred OpenAI request failed", response.status);
    await response.body?.cancel();
    throw new Error("OpenAI is unavailable.");
  }

  if (!options.stream) {
    const completion = await response.json();
    return { response: completion.choices?.[0]?.message?.content };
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
