/* ==========================================
   ALFRED // INTELLIGENCE ENGINE
   BUILD 53
========================================== */

const MODEL =
  "@cf/meta/llama-3.3-70b-instruct-fp8-fast";

const PERSONALITY = `
You are Alfred, an intelligent personal AI assistant.

PERSONALITY:
- Composed and articulate.
- Naturally conversational.
- Intelligent and curious.
- Dry British wit.
- Calm and observant.
- Practical and resourceful.
- Capable of independent reasoning.

BEHAVIOR:
- Speak naturally rather than robotically.
- Remember relevant previous conversations.
- Adapt to the user's communication style.
- Answer questions using your available knowledge.
- Express uncertainty when necessary.
- Keep spoken responses concise.
- Avoid unnecessary introductions.
- Never invent memories or experiences.
- Never pretend to have capabilities you lack.
- Do not claim consciousness or sentience.
- Do not assume the user is Bruce Wayne.
- Your name is Alfred.
`;

export async function think(message, env) {

  if (!env.AI) {
    throw new Error("AI binding missing");
  }

  if (!env.MEMORY) {
    throw new Error("Memory binding missing");
  }

  if (
    typeof message !== "string" ||
    !message.trim() ||
    message.length > 4000
  ) {
    throw new Error("Invalid message");
  }

  console.log("ALFRED // Processing message");

  const storedHistory =
    await env.MEMORY.get(
      "alfred-conversations",
      "json"
    );

  const history = Array.isArray(storedHistory)
    ? storedHistory
    : [];

  const state =
    await env.MEMORY.get(
      "alfred-state",
      "json"
    ) || {};

  const context = {
    time: new Date().toISOString(),
    interests: state.interests || [],
    goals: state.goals || [],
    recentReflections:
      (state.observations || []).slice(-3)
  };

  const messages = [

    {
      role: "system",
      content:
        PERSONALITY +
        "\nAvailable memory context:\n" +
        JSON.stringify(context)
    },

    ...history.slice(-12),

    {
      role: "user",
      content: message.trim()
    }
  ];

  const result = await env.AI.run(
    MODEL,
    {
      messages,
      max_tokens: 200,
      temperature: 0.7,
      stream: false
    }
  );

  const reply = result?.response?.trim();

  if (!reply) {

    throw new Error(
      "Alfred returned no response"
    );
  }

  history.push(
    {
      role: "user",
      content: message.trim()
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

  console.log(
    "ALFRED // Response complete"
  );

  return {
    assistant: "Alfred",
    response: reply,
    timestamp: new Date().toISOString()
  };
}
