# Demo 07: Emergent Push-T + Focus & Tactile Fine-Motor Control

Built directly on top of Demo 06 (zero hardcoded contact patches, zero hardcoded orbit, learned 19×19 touch-built obstacle map, STM → LTM contact skills, Soft-MOSAIC $SE(2)$ dynamics memory, toggleable Coach), adding a **third continuous internal modulator: Focus $F(t)$**.

## The Triad of Continuous Modulators

1. **Surprise $S(t)$** ("My physics model is wrong") → raises plasticity / active probing / spawns or switches dynamics cards.
2. **Boredom $B(t)$** ("I'm stagnating") → drives novelty-seeking / skill-switching / Memory Reconsolidation — and **inhibits Focus** if fine pushes become too timid to budge the T-block!
3. **Focus $F(t)$** ("I'm close and overshooting / ping-ponging past the bullseye") → recruits fine-motor circuitry ONLY in the contact execution envelope (never slows orbiting!):
   - **Ping-pong & overshoot detection** with hysteresis (`< 28 cm` trigger, `< 34 cm` hold) so a 19 cm overshoot doesn't drop back to 4 N cannonballs.
   - **Fine force granularity + predicted-overshoot penalty** inside `planBehavior`.
   - **Distance-proportional Soft-Touch Landing** right before impact to eliminate the `C_CONTACT * vApp` whack.
   - **Closed-loop Tactile Admittance Force Control** using the robot's bumper force sensor: yields smoothly outward whenever felt force exceeds `chosenStrength` (crucial because touch-discovered surface positions have ±1 cm uncertainty!).
   - **Per-card learned `precisionBias`** calibrated toward the Focus level that successfully scores in each dynamics regime.

## Verified Headless A/B Results (`node demos/07_pusht_fine_control/verify.js`, 8 seeds)

| Suite (identical seeds, worlds, targets) | Agent | Solo P1 | Solo P2 | Solo Total | Overshoots | 50%→78% Conv | Avg Finish |
|---|---|---:|---:|---:|---:|---:|---:|
| **1. Coached (0–15s) → Normal T → Heavy Stem** | Demo 06 Baseline | 1.88 | 0.25 | 2.13 | 29.5 | 71% (17/24) | 13.1 s |
| | **Demo 07 Focus** | 1.75 | **0.75** | **2.50** | **19.1** (-35%) | **77%** (20/26) | 18.8 s |
| **2. Coached (0–15s) → Normal T → Casters + Ice** | Demo 06 Baseline | 1.88 | 0.00 | 1.88 | 19.3 | 65% (15/23) | 12.4 s |
| | **Demo 07 Focus** | 1.75 | **0.13** | 1.88 | **16.9** (-12%) | **68%** (15/22) | 15.8 s |
| **3. Pure Blank-Slate Solo (No Coach, 0–90s)** | Demo 06 Baseline | 0.50 | 0.25 | 0.75 | 26.8 | 46% (6/13) | 37.3 s |
| | **Demo 07 Focus** | **0.63** | **0.63** | **1.25** (+67%) | **18.3** (-32%) | **67%** (10/15) | **23.6 s** (-37%) |
