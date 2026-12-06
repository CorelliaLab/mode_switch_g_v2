# Adaptive Dynamics — Exploratory Demo Series (Demos 01–10)

This directory packages a 10-demo exploratory research arc investigating **online, demonstration-free, zero-pretraining adaptive motor learning, dynamics identification, emergent skill accumulation, and autonomous sparse-reward goal discovery** in 2D physics environments.

It directly follows up on the open conclusions from [`CorelliaLab/mode_switch_g`](https://github.com/CorelliaLab/mode_switch_g) and was built iteratively as interactive HTML/JS/Node prototypes before moving to formalization in a dedicated repository.

## Reading Order (For Agents & Researchers)

| Document | Purpose |
| :--- | :--- |
| [`OVERALL_SUMMARY.md`](OVERALL_SUMMARY.md) | **Start here.** High-level synthesis of the entire 10-demo arc, core discoveries, quantitative progression, honest boundaries/tradeoffs, and formalization recommendations. |
| [`SYSTEM_BLOCK_DIAGRAM.md`](SYSTEM_BLOCK_DIAGRAM.md) | Control-style system architecture block diagram (Mermaid + ASCII + "The Diagram in Words" + signal/timescale interfaces + ablation map), styled after `mode_switch_g`. |
| [`MECHANISMS_EXPLAINED.md`](MECHANISMS_EXPLAINED.md) | Plain-language explanation of every mechanism in the full agent (Demo 10), why each exists, what fails without it, and exact symbol references into `sim.js`. |
| [`DEMO_FINDINGS.md`](DEMO_FINDINGS.md) | Chronological findings for Demos 01–10: hypotheses, architectural deltas, emergent bugs discovered & fixed, verified headless multi-seed benchmarks, and honest boundaries. |
| [`demos/`](demos/) | All 10 self-contained, runnable prototypes (`01_manipulation_dynamics` through `10_frustration_cycle_breaker`), each with `sim.js`, `index.html`, `verify.js`, and `README.md`. |

## Directory Structure

```text
adaptive_dynamics/
├── README.md                         # This index
├── OVERALL_SUMMARY.md                # Cross-series synthesis & formalization roadmap
├── DEMO_FINDINGS.md                  # Per-demo hypotheses, bugs fixed, and verified numbers
├── MECHANISMS_EXPLAINED.md           # Plain-language guide to all agent mechanisms
├── SYSTEM_BLOCK_DIAGRAM.md           # Control block diagram (Mermaid + ASCII + interfaces)
└── demos/
    ├── 01_manipulation_dynamics/     # Soft-MOSAIC + 2D pushing dynamics (no per-regime scripts)
    ├── 02_boredom_surprise/          # Continuous Boredom meter + stuck-trap escape
    ├── 03_boredom_reconsolidation/   # Decoupled True Boredom + Memory Reconsolidation
    ├── 04_multijoint_locomotion/     # Non-convex 4-joint PBD crawler gait discovery & recall
    ├── 05_pusht_dynamics/            # Push-T online SE(2) mobility tensor + pivot discovery
    ├── 06_pusht_emergent_skills/     # Zero hardcoded patches/orbit: touch grid + STM->LTM spots
    ├── 07_pusht_fine_control/        # Focus modulator + closed-loop tactile admittance
    ├── 08_pusht_skill_accumulation/  # Basal stigmergic procedural skills + chaining + compilation
    ├── 09_curriculum_goal_discovery/ # Sparse-reward GoalModel + 5-chapter curriculum + elastic bank
    └── 10_frustration_cycle_breaker/ # Two-timescale Frustration + friction-scaled committed escape
```

## Running Headless Verifications

Every demo includes a deterministic, headless Node.js benchmark (`verify.js`) with zero external dependencies (Node 18+):

```bash
node adaptive_dynamics/demos/05_pusht_dynamics/verify.js
node adaptive_dynamics/demos/09_curriculum_goal_discovery/verify.js
node adaptive_dynamics/demos/10_frustration_cycle_breaker/verify.js
```

Every `index.html` is a standalone interactive browser simulation (uses sibling `sim.js`).
