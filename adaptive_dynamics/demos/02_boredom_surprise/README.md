# Demo 02 — Soft Surprise + Boredom Meter

Stashed as a separate prototype (preserving [`demos/01_manipulation_dynamics/`](../01_manipulation_dynamics/) intact).

## What changed from Demo 01
In Demo 01, the Memory Robot could occasionally stall in a **zero-surprise local minimum** (e.g., box pinned along the bottom bumper rail right next to a hazard: pushing straight hits the hazard, doing nothing has the lowest 0.6 s MPC cost, and because nothing moves, prediction error stays ~0% forever).

Demo 02 adds a continuous **Boredom Meter $B(t) \in [0, 1]$** alongside **Soft Surprise $S(t) \in [0, 1]$**:
- **When it climbs:** Low surprise + low sensory novelty / box stuck in the same neighborhood outside the Drop Zone.
- **What it drives (smoothly, like Surprise):**
  1. **Novelty-escape incentive in MPC:** Rewards pushing the box decisively away from the stagnant spot and toward open space, while penalizing inaction (`f = 0`).
  2. **Shared exploratory probing:** Unified curiosity drive $\max(S(t), 0.85\,B(t))$ injects gentle contact-angle and motor probes to generate fresh information—without polluting the specialist memory shelf with fake spawns.
- **Built-in `Test Stuck Trap` button:** Places both arenas into the exact bottom-left hazard trap so you can watch Demo 01 freeze while Demo 02 gets bored, breaks free, and scores.

## Headless Verification (`node verify.js`)

### Test 1: Exact Stuck-Trap Escape (15 s window)
- **Demo 01 (No Boredom):** `0` goals, `escapedDist = 0.00` (**STUCK** for the entire 15 s).
- **Demo 02 (With Boredom):** Boredom climbs to `45%` → breaks out → **first goal at `2.30 s`**, **`2` goals** in 15 s.

### Test 2: Full 10-Stage Coach Curriculum (8 seeds)
| Agent | Learn Goals | Recall Goals | Recall Crashes | Crashes / Recall Goal |
| --- | ---: | ---: | ---: | ---: |
| **Demo 02 (Surprise + Boredom)** | **7.63** | **7.00** | **9.25** | **1.32** |
| Demo 01 (No Boredom) | 7.13 | 5.88 | 14.50 | 2.47 |
| Forgetful Robot (Single RLS) | 5.63 | 5.13 | 10.88 | 2.12 |
