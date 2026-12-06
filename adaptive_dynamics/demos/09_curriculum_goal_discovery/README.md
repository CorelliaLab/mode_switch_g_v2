# Demo 09: Autonomous Sparse-Reward Goal Discovery + 5-Chapter Adaptive Curriculum + Elastic Skill Bank

Built directly on top of Demo 08 (zero hardcoded contact patches, zero hardcoded orbit, learned 19×19 touch-built obstacle map, STM → LTM contact affordances, Soft-MOSAIC $SE(2)$ dynamics cards, Surprise / Boredom / Focus with tactile admittance, and Stigmergic Procedural Skill Memory).

## Three Major Capabilities Added

1. **Honest Sparse-Reward Goal Discovery (`GoalModel`, ZERO hardcoded `computePoseCost`!):**
   - The arena shows neutral landmarks (**Green Pad** and a scrambled **Blue Distractor Beacon**) plus table center, and emits **only a sparse binary reward pulse (`reward = 1`)** when the hidden environmental condition holds.
   - An online **Contrastive Goal Hypothesis Learner** compares sensory feature distributions across 6 neutral channels (`T ↔ Green Pos`, `T ↔ Green Ang`, `T ↔ Blue Pos`, `T ↔ Blue Ang`, `Bot ↔ Green`, `T ↔ Center`) at reward pulses vs. background states (plus negative evidence when sitting near a cue with no reward).
   - Once the active cue collapses to low variance, the agent **synthesizes its own internal cost function $\hat{J}(s)$**, automatically tightens its learned orientation weight as Chapter 3 narrows the acceptance tolerance, and detects **Reward Surprise** to re-associate if the active pad flips (`Green ↔ Blue`) mid-run!
2. **5-Chapter Adaptive Textbook Curriculum (Environmental Set-Designer):**
   - **Ch. 1 — Goal Association (1-Tap Shaping):** T starts centimeters from the pad with pusher behind it; distractor scrambled every trial.
   - **Ch. 2 — Coarse Motor & Maneuvers (Wide Pad, 48% IoU):** Structured drill rotation (straight slides, 90° pivots, 180° flips, cross-table sweeps) rapidly builds 360° spots & coarse multi-step skills.
   - **Ch. 3 — Fine-Motor Tightening (56% → 68% → 78% IoU):** Progressive tolerance tightening with linear precision-docking & tilt-tuck drills.
   - **Ch. 4 — Full Mastery + Adaptive Weakness Drills (78% IoU):** Tracks slowest pose buckets (deadpoints) and serves targeted practice drills alongside full random Push-T.
   - **Ch. 5 — Dynamical Robustness Exam:** Rotates Normal T, Heavy Bar, Heavy Stem, and Casters + Ice with wind gusts.
3. **Elastic Procedural Skill Bank (`Core Floor = 8 ↔ Ceiling = 32`):**
   - Grows elastically under rising metabolic admission pressure (`14 → 32`) when genuinely novel niches appear, and shrinks organically back toward the 8-skill core floor as absorbed intermediates and stale skills decay.

## Verified 3-Way Headless Benchmark (`node demos/09_curriculum_goal_discovery/verify.js`, 8 seeds)

All three agents train for `0–180 s` on Normal T, then face the **EXACT SAME standardized 120 s Full Push-T Final Exam (`180–300 s`, `IoU ≥ 0.78`)**:

| Suite (8 seeds, identical 120 s Final Exam) | Agent | Goal Discovery | **Exam Goals** | Avg Exam Solve | Learned `AngW` | Elastic Bank (`End / Peak / Pruned`) | Compiled (`Cum`) |
|---|---|---|---:|---:|---:|---|---:|
| **1. Normal T Final Exam (`180–300s`)** | **A. Demo 09 Curriculum (Sparse Reward ONLY)** | **8/8 (avg `3.4s`)** | **3.75** | **22.5 s** (-24%) | **1.00** | `15.0 / peak 24.1 / pruned 19.0` | **3.1** |
| | B. Unstructured (Sparse Reward ONLY) | 0/8 | 0.00 | n/a | 0.00 | `0.0 / 0.0 / 0.0` | 0.0 |
| | C. Demo 08 Reference (Oracle Goal Formula) | Oracle (`0.0s`) | 3.63 | 29.6 s | 1.00 | `15.9 / peak 17.4 / pruned 11.9` | 1.1 |
| **2. Heavy Stem Transfer Exam (`180–300s`)** | **A. Demo 09 Curriculum (Sparse Reward ONLY)** | **8/8 (avg `3.4s`)** | **1.75** | 47.5 s | **1.00** | `11.1 / peak 24.1 / pruned 18.9` | **2.6** |
| | B. Unstructured (Sparse Reward ONLY) | 0/8 | 0.00 | n/a | 0.00 | `0.0 / 0.0 / 0.0` | 0.0 |
| | C. Demo 08 Reference (Oracle Goal Formula) | Oracle (`0.0s`) | **2.00** | **34.8 s** | 1.00 | `10.1 / peak 16.0 / pruned 12.1` | 0.6 |
