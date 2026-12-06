# Demo 01 — 2D Manipulation Dynamics & Soft-Surprise Memory

A lightweight, playable prototype testing the bridge from **online dynamics learning** to **coachable manipulation behaviors**, incorporating the three follow-up directions from [`mode_switch_g`](https://corellialab.github.io/mode_switch_g/):

1. **Behavior emerges from dynamics + planning (no per-regime scripts):** Both agents share the exact same sampling MPC pushing planner (`planManipulationAction` in `sim.js`). Swapping hidden object/effector physics automatically produces distinct physical strategies:
   - **Normal Block** ($B=I, M=I, \mu=3.2$): direct push from behind.
   - **Skew Pivot** ($M=R(+68^\circ)$): manipulator orbits to the flank and pushes obliquely so the unbalanced object slides straight to the target.
   - **Bungee Spring** (elastic tether to $(-0.95, 0.45)$): leans and arcs against the spring pull.
   - **Ice + Drift** ($\mu=0.42$ + cross-drift): gentle taps and braking to avoid overshooting into hazards.
   - **Flipped + Skew** ($B=-I, M=R(-55^\circ)$): inverted gripper controls + clockwise object deflection.
2. **Soft, continuous surprise modulation (`Soft-MOSAIC`):** Instead of a brittle binary alarm that trips on gusts, Huber-clipped prediction errors drive soft responsibility weights across archived specialist modules plus a smooth surprise signal $S(t) \in [0, 1]$ that continuously dials up active probing (micro-wiggles + alternating contact angles to make the $2\times 2$ contact matrix $M$ identifiable), hazard safety cushion, and working-slot plasticity.
3. **Coach curriculum:** Sequencing dynamics regimes populates a library of consolidated specialist memories (`Locked`), which snap back via soft recall when earlier worlds return.

## Files

- `sim.js` — Shared physics engine, 5 regimes, MPC manipulation planner, `Soft-MOSAIC` agent, fair `Single-Fast` continuous RLS baseline, and `Oracle`.
- `index.html` — Self-contained interactive twin-arena viewer (open directly in any browser).
- `verify.js` — Headless Node benchmark comparing `Soft-MOSAIC`, `Single-Fast`, and `Oracle` across the 10-stage Coach Curriculum (5 Learn stages → 5 Pop-Quiz Recall stages), with and without random 0.35 s gusts.

## Headless Verification (`node verify.js`, 8 seeds)

| Condition | Agent | Learn Goals | Recall Goals | Recall Crashes | Crashes / Recall Goal |
| --- | --- | ---: | ---: | ---: | ---: |
| No gusts | **Soft-MOSAIC** | **8.88** | **5.63** | 10.50 | **1.86** |
| No gusts | Single-Fast (RLS) | 4.88 | 2.50 | 9.88 | 3.95 |
| No gusts | Oracle (ref.) | 10.63 | 9.88 | 14.88 | 1.51 |
| 0.35 s random gusts | **Soft-MOSAIC** | **6.88** | **5.38** | 13.38 | **2.49** |
| 0.35 s random gusts | Single-Fast (RLS) | 5.88 | 3.75 | 10.88 | 2.90 |
| 0.35 s random gusts | Oracle (ref.) | 12.25 | 10.00 | 14.63 | 1.46 |

Run locally:
```bash
node verify.js
```
