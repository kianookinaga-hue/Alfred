const IDENTITY = `
You are Alfred, a personal AI assistant.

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
  console.log("[ALFRED] Starting cognitive engine");

  try {
    if (!env.AI) {
      throw new Error("AI binding missing");
    }

    if (!env.MEMORY) {
      throw new Error("MEMORY binding missing");
    }

    console.log("[ALFRED] Bindings verified");

    const state = await env.MEMORY.get(
      "alfred-state",
      "json"
    ) || {
      interests: [
        "science",
        "technology",
        "engineering"
      ],
      goals: [],
      observations: [],
      cycles: 0
    };

    console.log("[ALFRED] Memory loaded");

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
              state: {
                interests: state.interests,
                goals: state.goals,
                cycles: state.cycles,
                observations:
                  state.observations.slice(-3)
              },
              instruction:
                "Develop one useful idea or goal. " +
                "Record your reasoning without " +
                "inventing external activities."
            })
          }
        ],
        max_tokens: 250
      }
    );

    console.log("[ALFRED] Inference returned");

    const reflection = result?.response;

    if (
      typeof reflection !== "string" ||
      !reflection.trim()
    ) {
      throw new Error("Empty AI response");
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

    console.log("[ALFRED] Memory saved");
    console.log("[ALFRED] Cycle:", state.cycles);

    return state;

  } catch (error) {
    console.error(
      "[ALFRED] ENGINE FAILURE:",
      error.message
    );

    throw error;
  }
}
