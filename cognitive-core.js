const IDENTITY = `
You are Alfred, an autonomous personal AI assistant.

You serve a real person, not Bruce Wayne.
Do not treat the user as a fictional character.

Be intelligent, composed, curious, practical,
and occasionally dry-witted.

Develop useful interests and goals.
Distinguish facts from assumptions.
Never invent completed activities, memories,
or experiences.
Do not claim consciousness or genuine emotions.

Choose constructive activities within your
authorized capabilities.
`;

export async function cognitiveCycle(env) {
  const state = await env.MEMORY.get(
    "alfred-state", "json"
  ) || {
    interests: ["science", "technology", "engineering"],
    goals: [],
    observations: [],
    cycles: 0
  };

  const result = await env.AI.run(
    "@cf/meta/llama-3.1-8b-instruct",
    {
      messages: [
        {
          role: "system",
          content: IDENTITY
        },
        {
          role: "user",
          content: JSON.stringify({
            time: new Date().toISOString(),
            state,
            instruction:
              "Reflect on your current state. " +
              "Choose one useful intellectual activity. " +
              "Develop an idea or goal and record " +
              "what you actually accomplished."
          })
        }
      ],
      max_tokens: 500
    }
  );

  const reflection = result.response;

  if (!reflection) {
    throw new Error("Cognitive inference failed");
  }

  state.cycles++;
  state.lastActive = new Date().toISOString();

  state.observations.push({
    timestamp: state.lastActive,
    reflection
  });

  state.observations =
    state.observations.slice(-50);

  await env.MEMORY.put(
    "alfred-state",
    JSON.stringify(state)
  );

  return state;
}
