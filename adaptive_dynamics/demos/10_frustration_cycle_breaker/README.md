# Demo 10: Frustration / Two-Timescale Boredom & Committed Cycle-Breaker

Built directly on top of Demo 09 (bit-for-bit identical when `enableFrustration: false`, leaving Demos 01–09 untouched).

## What Was Added (Quartet of Continuous Modulators: Surprise, Boredom, Focus + Frustration)

1. **Non-Relaxing Episode-Best Progress Tracker (`episodeBestCost`):**
   - Short-term Boredom's rolling `bestPoseCostWindow` can be fooled by periodic limit cycles (rocking back and forth or chasing the T around the arena).
   - **Frustration** only resets when the agent beats its *true* episode-best cost on the current target (`curCost < episodeBestCost - 0.015` or `estIoU > episodeBestIoU + 0.065`), and only begins climbing after `15 s` of true stagnation so normal solves are never interrupted.
2. **Committed Walk-Around + Friction-Scaled Re-Orienting Jolt (`joltEscape`):**
   - Fixes the 83 ms snap-back amnesia bug: once Frustration reaches `80%`, the agent locks in a committed escape, rolls out alternate under-visited contact spots to pick a **wall-safe, non-punting re-orienting twist** scaled by its own learned friction (`model.muX / 4.8`), walks around via Dijkstra, and delivers a decisive `0.28–0.38 s` twist (pausing `0.55 s` first if the T is sliding wildly under physics surprise!).
   - Because the jolt produces real contact syllables in `eligTrace`, successful breakouts accumulate directly into the Elastic Skill Bank.
3. **Frustration-Driven Reconsolidation:**
   - If Frustration climbs while dynamics surprise is genuinely high (`surprise > 0.36`, `maturity > 0.62`), thaws stale card plasticity or spawns a fresh specialist card even when bouncing costs fool short-term Boredom.

## Verified 8-Seed Long-Horizon A/B Results (`node demos/10_frustration_cycle_breaker/verify.js`)

Parity check (`enableFrustration: false` vs Demo 09 over 60 s): **`diff = 0.00e+0`**.

| Suite (8 seeds, identical worlds & targets) | Agent | Primary Goals | Ch.5 / Per-Regime Breakdown | Stalls > 45 s | Avg Max Stall | Jolts |
|---|---|---:|---|---:|---:|---:|
| **1. 400 s Sparse Curriculum (`Ch.1 → Ch.5`)** | Demo 09 (`Frust OFF`) | `6.75` Full | Ch.5 = `0.63` | `1.50` | `64.7 s` | — |
| | **Demo 10 (`Frust ON`)** | **`8.63`** (+28%) | **Ch.5 = `2.25`** (3.6×!) | **`1.13`** (-25%) | **`58.7 s`** | `4.0` |
| **2. 360 s Unstructured 4-Regime Stress** | Demo 09 (`Frust OFF`) | **`7.13`** | `N=1.25 HS=1.50 HB=2.38 Ice=2.00` | `3.25` | **`106.8 s`** | — |
| *(Normal → HeavyStem → HeavyBar → Ice)* | Demo 10 (`Frust ON`) | `6.38` | `N=1.75 HS=1.38 HB=2.13 Ice=1.13` | **`2.88`** (-11%) | `125.5 s` | `4.5` |
