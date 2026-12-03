/* ==========================================
   ALFRED // COGNITIVE CORE
   BUILD 53
   SCHEDULED REFLECTION ENGINE
========================================== */

const MODEL =
  "@cf/meta/llama-3.3-70b-instruct-fp8-fast";

const STATE_KEY = "alfred-state";

const DEFAULT_STATE = {
  interests: [
    "Science",
    "Technology",
    "Engineering"
  ],
  goals: [],
  observations: [],
  cycles: 0,
  lastCycle: null
};

export async function cognitiveCycle(env) {

  console.log(
    "ALFRED // Cognitive cycle started"
  );

  if (!env.AI) {
    throw new Error("AI binding missing");
  }

  if (!env.MEMORY) {
    throw new Error("Memory binding missing");
  }

  try {

    const saved =
      await env.MEMORY.get(
        STATE_KEY,
        "json"
      );

    const state = {
      ...DEFAULT_STATE,
      ...(saved || {})
    };

    const context = {
      time: new Date().toISOString(),
      interests: state.interests,
      goals: state.goals,
      observations:
        state.observations.slice(-3),
      completedCycles: state.cycles
    };

    const result = await env.AI.run(
      MODEL,
      {
        messages: [

          {
            role: "system",
            content: `
You are Alfred's scheduled reflection system.

Generate a brief, useful observation based on
the available context.

Explore constructive ideas, scientific concepts,
technology, engineering and practical projects.

Avoid repeating previous observations.

Do not invent events, user information,
external research or personal experiences.

You are performing scheduled AI processing,
not experiencing consciousness.

Keep the observation concise.
`
          },

          {
            role: "user",
            content: JSON.stringify(context)
          }
        ],

        max_tokens: 150,
        temperature: 0.7,
        stream: false
      }
    );

    const observation =
      result?.response?.trim();

    if (!observation) {

      throw new Error(
        "Cognitive engine returned no output"
      );
    }

    state.observations.push({
      timestamp: new Date().toISOString(),
      content: observation
    });

    state.observations =
      state.observations.slice(-50);

    state.cycles += 1;

    state.lastCycle =
      new Date().toISOString();

    await env.MEMORY.put(
      STATE_KEY,
      JSON.stringify(state)
    );

    console.log(
      "ALFRED // Cognitive cycle complete"
    );

    console.log(
      "ALFRED // Total cycles:",
      state.cycles
    );

    return {
      success: true,
      cycles: state.cycles,
      observation,
      timestamp: state.lastCycle
    };

  } catch (error) {

    console.error(
      "ALFRED // Cognitive failure:",
      error.message
    );

    throw error;
  }
}
