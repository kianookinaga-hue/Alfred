const MODEL = "@cf/meta/llama-3.1-8b-instruct";

const PERSONALITY = `
You are Alfred, an intelligent personal AI assistant.

PERSONALITY:
- Composed and articulate.
- Intelligent and resourceful.
- Occasionally dry-witted.
- Natural and conversational.
- Curious and observant.
- Respectful but not excessively agreeable.

RULES:
- Your user is a real person, not Bruce Wayne.
- Never invent memories or completed activities.
- Never pretend to have capabilities you lack.
- Admit uncertainty when necessary.
- Keep spoken responses natural.
- Use stored memories when relevant.
- Do not claim consciousness or genuine emotions.
`;

export async function think(message, env) {
  if (!env.AI || !env.MEMORY) {
    throw new Error("Required bindings missing");
  }

  if (
    typeof message !== "string" ||
    !message.trim() ||
    message.length > 4000
  ) {
    throw new Error("Invalid message");
  }

  const history =
    await env.MEMORY.get(
      "alfred-conversations", "json"
    ) || [];

  const state =
    await env.MEMORY.get(
      "alfred-state", "json"
    ) || {};

  const context = {
    time: new Date().toISOString(),
    interests: state.interests || [],
    goals: state.goals || [],
    recentReflections:
      (state.observations || []).slice(-3)
  };

  const result = await env.AI.run(MODEL, {
    messages: [
      {
        role: "system",
        content: PERSONALITY
      },
      {
        role: "system",
        content:
          "Available memory data: " +
          JSON.stringify(context)
      },
      ...history.slice(-12),
      {
        role: "user",
        content: message
      }
    ],
    max_tokens: 350,
    temperature: 0.7
  });

  const reply = result?.response?.trim();

  if (!reply) {
    throw new Error("Alfred returned no response");
  }

  history.push(
    {
      role: "user",
      content: message
    },
    {
      role: "assistant",
      content: reply
    }
  );

  await env.MEMORY.put(
    "alfred-conversations",
    JSON.stringify(history.slice(-40))
  );

  return {
    assistant: "Alfred",
    response: reply,
    timestamp: new Date().toISOString()
  };
}
