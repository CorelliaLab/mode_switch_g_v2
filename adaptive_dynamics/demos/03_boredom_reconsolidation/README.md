# Demo 03 — True Boredom + Memory Reconsolidation

Stashed separately so [`demos/01_manipulation_dynamics/`](../01_manipulation_dynamics/) and [`demos/02_boredom_surprise/`](../02_boredom_surprise/) remain intact.

## The "Surprise Limbo / Jitter Reward-Hack" caught in Demo 02
In Demo 02, if a Locked memory card ever consolidated with a hallucinated free-motion force (e.g. `Skew +64° · Spring 1.7 · Ice μ=0.2` on real `Crooked +68°`):
1. The model predicted the stationary box should glide on its own → kept **Surprise pinned around ~52%** even while nothing moved.
2. Demo 02 suppressed Boredom whenever `Surprise > 45%`, so **Boredom stayed at 0%** (jittering/static surprise effectively reward-hacked Boredom!).
3. Meanwhile `52% < 72%` spawn threshold, so the locked memory stayed frozen forever while the robot hovered and jittered in place.

## Three principled fixes in Demo 03
1. **True Boredom (decoupled from static Surprise):** Measures actual physical box movement/progress—static surprise can no longer silence Boredom when the box isn't moving.
2. **Escalating committed escape (zero jitter-lock):** As Boredom rises, it turns off rapid angle-flipping probes, targets effector micro-wiggles *only* when effector error `errEff` is actually high, relaxes trust in hallucinated free-motion drift, and commits to an increasingly firm push into open space until the box breaks free.
3. **Memory Reconsolidation + Ridge Shrinkage:** If Boredom AND Surprise are elevated together on a locked memory (`boredom > 0.45 && surprise > 0.25`), plasticity smoothly thaws and relaxes hallucinated spatial forces (`w0, Wp → 0`) so the stale memory repairs itself in place; mild ridge shrinkage during free-motion RLS also prevents collinear fake springs from forming in the first place.

## Headless Verification (`node verify.js`)
- **Surprise-Limbo Jitter Trap (16 s):**
  - Demo 02 (Legacy Boredom): `0` goals (`STUCK`).
  - **Demo 03 (True Boredom + Reconsolidation):** **`2` goals** (first delivery in **`2.12 s`**).
- **Zero-Surprise Corner Trap (16 s):**
  - Demo 02: first delivery in `8.32 s`.
  - **Demo 03:** first delivery in **`2.02 s`** (4× faster).
- **Full 10-Stage Coach Curriculum (8 seeds):**

| Agent | Learn Goals | Recall Goals | Recall Crashes | Crashes / Recall Goal |
| --- | ---: | ---: | ---: | ---: |
| **Demo 03 (True Boredom + Reconsolidation)** | **8.38** | **7.75** | 12.38 | **1.60** |
| Demo 02 (Legacy Boredom) | 8.13 | 6.75 | 12.50 | 1.85 |
| Forgetful Robot (Single RLS) | 7.63 | 5.25 | 9.75 | 1.86 |
