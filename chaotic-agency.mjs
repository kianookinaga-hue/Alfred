// Bounded deterministic readiness dynamics. These signals do not represent
// subjective feeling or consciousness.
const clamp01 = value => Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 0;

export function createChaoticAgency({ seed = 0.3719, r = 3.87 } = {}) {
  const param = Number.isFinite(r) ? Math.max(3.57, Math.min(3.99, r)) : 3.87;
  let x = Number.isFinite(seed) && seed > 0.01 && seed < 0.99 ? seed : 0.3719;
  let tick = 0;
  return {
    get state() {
      return { x: Number(x.toFixed(6)), tick, r: param };
    },
    next({ freeEnergy = 0, quiet = false, listening = false } = {}) {
      x = param * x * (1 - x);
      if (x <= 0.0001 || x >= 0.9999) x = 0.3719;
      tick++;
      const surprise = clamp01(freeEnergy / 3);
      const perturbation = (x - 0.5) * 0.16;
      const baseAlert = quiet ? 0.25 : listening ? 0.78 : 0.52;
      return {
        tick,
        chaos: Number(x.toFixed(6)),
        alertness: Number(clamp01(baseAlert + surprise * 0.25 + perturbation).toFixed(4)),
        listeningFocus: Number(clamp01((listening ? 0.85 : 0.35) + perturbation * 0.5).toFixed(4)),
        anticipation: Number(clamp01(
          0.4 + surprise * 0.35 + (quiet ? -0.15 : 0.05) + perturbation
        ).toFixed(4)),
        poise: Number(clamp01(0.75 - surprise * 0.15 + perturbation * 0.4).toFixed(4))
      };
    },
    reset(newSeed = seed) {
      x = Number.isFinite(newSeed) && newSeed > 0.01 && newSeed < 0.99 ? newSeed : 0.3719;
      tick = 0;
    }
  };
}
