# Alfred cognitive architecture research — Phase 1

**Status:** offline experimental prototype. No change to the production Worker,
prompts, services, memory or calendar. No external actions, provider calls or
background jobs. Tests use only synthetic observations.

## Question

Can a small, persistent, evidence-grounded workspace improve continuity,
uncertainty handling and evidence-driven prioritization compared with a
stateless input/output baseline? These are functional engineering properties,
not a test of subjective experience. Sapience (reasoning/judgment) and
phenomenal consciousness (subjective experience) are distinct concepts.

## Research basis

- Butlin et al., *Consciousness in Artificial Intelligence: Insights from the
  Science of Consciousness* (2023): [arXiv:2308.08708](https://arxiv.org/abs/2308.08708).
  The authors derive possible indicators from multiple theories, including
  recurrent processing, global workspace and higher-order approaches. Meeting
  indicators is not sufficient to establish consciousness.
- Butlin et al., *Identifying indicators of consciousness in AI systems* (2026),
  Trends in Cognitive Sciences 30(6), 488–501:
  [doi:10.1016/j.tics.2025.10.011](https://doi.org/10.1016/j.tics.2025.10.011).
  The paper describes using theory-derived indicators to inform uncertain
  assessments and warns about both over- and under-attribution.
- Park et al., *Generative Agents: Interactive Simulacra of Human Behavior*
  (2023): [arXiv:2304.03442](https://arxiv.org/abs/2304.03442).
  Observation, memory retrieval, reflection and planning can contribute to
  coherent simulated behavior, not proof of experience.

## Existing system and isolation

Alfred's existing `self-awareness.js` supplies periodically recorded operational
status, `cognitive-core.js` reflects on changed conversation context,
`autonomous-executive.js` selects bounded read-only jobs, and `worker.js` schedules
background work. This prototype is not imported by those modules.

The research workspace stores only a fixed vocabulary of synthetic binary
observations, their source identities and timestamps. It assumes observations
come from a trusted test harness; source names are not authentication. It removes
stale data, revises same-source claims, detects unresolved disagreement and
prioritizes reviewable issues. It has a serializable state and a read-only
functional self-model. A proper scoring function measures externally validated
binary predictions, but no predictor has yet been trained or evaluated.

## Reproduce

Use Node 24, matching the existing project:

```sh
node --test tests/sapience-research.test.mjs
node research/sapience/benchmark.mjs
```

The benchmark is a tiny development fixture, not independent validation. It
compares the workspace with a same-input stateless ablation; test cases are
designed to exercise the architecture and must not be interpreted as general
performance. Do not turn these results into a "consciousness percentage."

## Research roadmap and release gates

| Phase | Hypothesis and experiment | Gate |
|---|---|---|
| 1. Functional workspace | Synthetic tests for persistence, freshness, contradictions, revision, scope limits and prioritization. | All development tests pass; publish reproducible comparisons and known limitations. |
| 2. Grounded perception | Read-only adapter for simulated service telemetry. Compare against a fixed observation log with missing, stale, and adversarial inputs. | No unsupported status claims on held-out scenarios; provenance and timestamps must survive restarts. |
| 3. Metacognition | Generate bounded predictions, verify outcomes independently, calculate Brier score and compare to a simple base-rate predictor. Include confidence calibration and abstention. | Pre-register evaluation and compare on held-out scenarios; do not treat self-reports as independent evidence. |
| 4. Attention and integration | Test cross-module access and competition for limited attention. Disable modules individually and compare task success and errors. | Show reproducible causal contributions instead of just describing the modules. |
| 5. Reflection and adaptation | Compare fixed-memory, retrieval-only and reflection-enabled systems on novel tasks. Separate verified memories from generated hypotheses and track correction. | Improvement over controls without increased fabrication or scope violations. |
| 6. Theory review | Compare observed mechanisms with multiple published indicator frameworks; document failures, alternative explanations and possible welfare uncertainty. | Independent review; do not label the system conscious from tests or verbal self-reports. |

Before any integration, preregister larger randomized held-out datasets,
metrics and thresholds, freeze the baseline, rerun the full release suite, and
review results. Use synthetic data until explicit authorization for real data.
Production deployment is a separate approval. Any later background execution
must be bounded by permissions, time and cost, with auditable shutdown and
rollback. Do not enable self-modification, unrestricted tools, surveillance,
or attempts to evade shutdown. Use no artificial distress, punishment, or
manufactured attachment as a research objective.

The initial tests establish limited implementation behavior only. They do not
validate a biological theory, infer subjective states, establish sapience, or
demonstrate consciousness.
