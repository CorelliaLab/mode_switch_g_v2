# Demo 08: Emergent Push-T + Stigmergic Procedural Skill Accumulation, Chaining & Compilation

Built directly on top of Demo 07 (bit-for-bit identical when `enableSkills: false` — zero hardcoded contact patches, zero hardcoded orbit, learned 19×19 touch-built obstacle map, STM → LTM contact affordances, Soft-MOSAIC $SE(2)$ dynamics cards, Surprise / Boredom / Focus modulators with closed-loop tactile admittance, and toggleable Coach).

## Basal Stigmergic Skill Memory (14 Fixed Registers)

1. **Invariant Relative State Key `(rx, ry, Δθ)`:** Target pose expressed in the T-block's own body frame, using exact Cartesian precision near the goal (`< 28 cm`) and polar-log `(bearing, logDist, Δθ)` coordinates in the mid/far workspace so strategies generalize cleanly across table positions, orientations, and sweep distances without assuming object symmetry.
2. **Self-Discovered Motor Syllables:** Segments continuous contact episodes on the robot's *own* learned affordances into global body-frame push tokens `(rx, ry, nx, ny, angOff, effort, duration)`.
3. **Soft-Edge Eligibility Window + Dual Predictive Triggers:** A fading sliding trace of recent syllables deposits pheromone on:
   - **Goal solves** (endgame fragments + backward-chained setup moves),
   - **Successful skill completions** (backward chaining `[Setup → call(S)]` when a push drops the T into a trusted skill's entry basin),
   - **Major mid-workspace breakthroughs** (capturing lucky Boredom rescues and large 180° flips even before scoring).
4. **Fixed-Register Lifecycle (`Fragment → Basic → Chained → Compiled → Decay/Eviction`):**
   - Intermediate **Chained** skills (`[Step A → call(S_sub)]`) **compile** once confirmed, absorbing `S_sub`'s steps inline so they become self-contained 2–4 step maneuvers.
   - Eviction protects high-standalone-utility basics (e.g., frequent endgame docks) while reclaiming absorbed-only intermediates and time-decayed stale skills.
5. **Global Skill Geometry + Regime-Tagged Confidence:** Skills optimistically transfer into unseen dynamics regimes (like trying a stair-climbing gait on a hill), adapt/decay confidence *only for that regime* on surprise-abort, and preserve original-regime confidence intact.
6. **Unified Mental-Rollout Competition + Closed-Loop Execution:** Matching multi-step skills roll out `Step 0 → Step 1 → Step 2` through the active $SE(2)$ dynamics card (paying real orbiting `arcDist`) and commit only when they genuinely beat the reactive 2-step yardstick. During execution, each step optimizes `(angOff, strength)` closed-loop toward the next step's entry pose (or the goal) with Focus/admittance and surprise-abort safety.

## Verified Headless A/B Results (`node demos/08_pusht_skill_accumulation/verify.js`, 8 seeds × 240 s)

Parity check (`enableSkills: false` vs Demo 07 over 45 s): **`diff = 0.00e+0`**.

| Suite (8 seeds × 240 s, identical worlds & targets) | Agent | W1 | W2 | W3 | **Solo Total** | Avg Solve (`W1 → W3`) | Skill Bank (`Bas / Ch / Cmp`) |
|---|---|---:|---:|---:|---:|---:|---|
| **1. Mastery Arc (Coach 0–15s → Solo Normal T)** | Demo 07 (`Skills OFF`) | 2.00 | 2.13 | 2.25 | 6.38 | 25.5s → 39.1s | — |
| | **Demo 08 (`Skills ON`)** | **2.75** | 1.88 | 2.00 | **6.63** | 25.1s → **27.9s** (-29%) | `6.5 / 2.3 / 0.8` (`0.9` cum cmp) |
| **2. Pure Blank-Slate Solo (No Coach, 0–240s)** | Demo 07 (`Skills OFF`) | 1.38 | 2.38 | 1.63 | 5.38 | 38.5s → 37.5s | — |
| | **Demo 08 (`Skills ON`)** | 1.25 | 2.13 | **2.88** (+77%) | **6.25** (+16%) | 37.1s → **30.3s** | `9.1 / 2.8 / 0.6` (`10.6` evicted) |
| **3. Transfer & Regime Switch (Normal T → Heavy Stem @150s)** | Demo 07 (`Skills OFF`) | 1.75 | 2.25 | 1.75 | 5.75 | 28.1s → 47.3s | — |
| | **Demo 08 (`Skills ON`)** | **2.25** | 2.13 | **2.25** (+29%) | **6.63** (+15%) | 26.7s → 47.7s | `6.9 / 2.1 / 0.8` (`4.5` multi-reg) |
