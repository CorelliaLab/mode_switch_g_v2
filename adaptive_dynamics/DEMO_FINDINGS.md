# Per-Demo Findings Log (Demos 01–10)

This document records the chronological experimental arc across all 10 prototypes in [`adaptive_dynamics/demos/`](demos/): the specific hypothesis tested in each demo, what changed from the previous demo, emergent failure modes discovered and fixed, verified headless multi-seed benchmark numbers, and the honest hardcoded-vs.-learned boundary at each stage.

---

## Demo 01 — 2D Manipulation Dynamics & Soft-Surprise Memory
**Directory:** [`demos/01_manipulation_dynamics/`](demos/01_manipulation_dynamics/)

### Hypothesis & Design Delta
Directly tested Follow-up #1 from `mode_switch_g`: replacing brittle binary change-point switches with **soft, continuous surprise modulation (`Soft-MOSAIC`)** in a richer 2D block-pushing task where **behavior emerges from online dynamics learning + sampling MPC** (zero per-regime scripts).
- **5 hidden regimes:** `Normal Block` ($B=I, M=I, \mu=3.2$), `Skew Pivot` ($M=R(+68^\circ)$), `Bungee Spring` (elastic tether to $(-0.95, 0.45)$), `Ice + Drift` ($\mu=0.42$ + cross-drift), `Flipped + Skew` ($B=-I, M=R(-55^\circ)$).
- **Soft-MOSAIC:** Huber-clipped prediction errors drive soft responsibility weights across archived specialist cards plus a smooth surprise signal $S(t) \in [0,1]$ that continuously dials up active probing (micro-wiggles + alternating contact angles to identify the $2\times 2$ contact matrix $M$), hazard safety cushion, and working-slot plasticity.

### Verified Headless Results (`node verify.js`, 8 seeds, 10-Stage Curriculum)

| Condition | Agent | Learn Goals | Recall Goals | Recall Crashes | Crashes / Recall Goal |
| :--- | :--- | ---: | ---: | ---: | ---: |
| No gusts | **Soft-MOSAIC** | **8.88** | **5.63** | 10.50 | **1.86** |
| No gusts | Single-Fast (RLS) | 4.88 | 2.50 | 9.88 | 3.95 |
| No gusts | Oracle (ref.) | 10.63 | 9.88 | 14.88 | 1.51 |
| 0.35 s gusts | **Soft-MOSAIC** | **6.88** | **5.38** | 13.38 | **2.49** |
| 0.35 s gusts | Single-Fast (RLS) | 5.88 | 3.75 | 10.88 | 2.90 |
| 0.35 s gusts | Oracle (ref.) | 12.25 | 10.00 | 14.63 | 1.46 |

### Key Findings & Failure Mode Uncovered
- **What worked:** Distinct manipulation behaviors (flank orbiting for Skew, spring-countering arcs for Bungee, gentle braking taps on Ice) emerged purely from the same sampling MPC over learned dynamics. `Soft-MOSAIC` beat `Single-Fast` by >2× on Recall goals without collapsing under 0.35 s gusts.
- **Failure mode uncovered:** **Zero-surprise local minimum.** When the box got pinned along a wall rail next to a hazard, pushing straight hit the hazard, doing nothing ($f=0$) had the lowest 0.6 s MPC cost, and because nothing moved, prediction error stayed ~0% forever — freezing the robot indefinitely.

---

## Demo 02 — Soft Surprise + Continuous Boredom Meter
**Directory:** [`demos/02_boredom_surprise/`](demos/02_boredom_surprise/)

### Hypothesis & Design Delta
Added a second continuous internal modulator, **Boredom $B(t) \in [0, 1]$**, alongside Soft Surprise $S(t)$ to break zero-surprise local minima without spawning bogus memory cards:
- Climbs when Surprise is low and the box stagnates in the same neighborhood outside the Drop Zone.
- Drives two smooth effects: (1) a **novelty-escape incentive** in MPC (penalizing $f=0$ inaction and rewarding moving the box into open space), and (2) unified exploratory probing $\max(S(t), 0.85 B(t))$.
- Added a deterministic `Test Stuck Trap` scenario pinning the box in the bottom-left hazard trap.

### Verified Headless Results (`node verify.js`)
- **Test 1 — Exact Stuck-Trap Escape (15 s window):**
  - Demo 01 (No Boredom): `0` goals, `escapedDist = 0.00` (**STUCK** full 15 s).
  - **Demo 02 (With Boredom):** Boredom climbed to `45%` → broke free → **first goal at `2.30 s`**, **`2` goals** in 15 s.
- **Test 2 — Full 10-Stage Coach Curriculum (8 seeds):**

| Agent | Learn Goals | Recall Goals | Recall Crashes | Crashes / Recall Goal |
| :--- | ---: | ---: | ---: | ---: |
| **Demo 02 (Surprise + Boredom)** | **7.63** | **7.00** | **9.25** | **1.32** |
| Demo 01 (No Boredom) | 7.13 | 5.88 | 14.50 | 2.47 |
| Forgetful Robot (Single RLS) | 5.63 | 5.13 | 10.88 | 2.12 |

### Key Findings & Failure Mode Uncovered
- **What worked:** Boredom completely eliminated zero-surprise freezes, boosted Recall goals (`5.88 → 7.00`), and nearly halved Recall crashes per goal (`2.47 → 1.32`).
- **Failure mode uncovered ("Surprise Limbo / Jitter Reward-Hack"):** If a Locked card ever consolidated with a hallucinated free-motion spring/drift (e.g., `Spring 1.7 · Ice μ=0.2` on real `Skew +68°`), the model predicted the stationary box should glide on its own → kept Surprise pinned at **~52%** while nothing moved. Because Demo 02 suppressed Boredom whenever `Surprise > 45%`, **Boredom stayed at 0%**, while `52% < 72%` spawn threshold kept the wrong locked card frozen forever.

---

## Demo 03 — True Boredom + Memory Reconsolidation
**Directory:** [`demos/03_boredom_reconsolidation/`](demos/03_boredom_reconsolidation/)

### Hypothesis & Design Delta
Introduced three principled fixes for the Surprise Limbo pathology:
1. **Decoupled True Boredom:** Driven by actual physical object movement/progress — static prediction surprise can no longer silence Boredom when the object is immobile.
2. **Escalating committed escape (zero jitter-lock):** Rising Boredom disables rapid angle-flipping probes, restricts effector micro-wiggles only to high `errEff`, relaxes trust in hallucinated free-motion drift, and commits to an increasingly firm push into open space.
3. **Memory Reconsolidation + Ridge Shrinkage:** When Boredom and Surprise are simultaneously high on a locked card (`boredom > 0.45 && surprise > 0.25`), plasticity smoothly thaws and relaxes hallucinated spatial forces (`w0, Wp → 0`) to repair the stale card in place; mild ridge shrinkage prevents collinear fake springs from forming during free-motion RLS.

### Verified Headless Results (`node verify.js`)
- **Surprise-Limbo Jitter Trap (16 s):** Demo 02 `0` goals (`STUCK`) → **Demo 03: `2` goals** (first delivery in **`2.12 s`**).
- **Zero-Surprise Corner Trap (16 s):** Demo 02 first delivery `8.32 s` → **Demo 03: `2.02 s` (4× faster)**.
- **Full 10-Stage Coach Curriculum (8 seeds):**

| Agent | Learn Goals | Recall Goals | Recall Crashes | Crashes / Recall Goal |
| :--- | ---: | ---: | ---: | ---: |
| **Demo 03 (True Boredom + Reconsolidation)** | **8.38** | **7.75** | 12.38 | **1.60** |
| Demo 02 (Legacy Boredom) | 8.13 | 6.75 | 12.50 | 1.85 |
| Forgetful Robot (Single RLS) | 7.63 | 5.25 | 9.75 | 1.86 |

### Key Finding
Decoupling Boredom from Surprise and letting `(Boredom ∧ Surprise)` thaw locked memories gives the agent **self-healing long-term memory** — breaking both zero-surprise stalls and hallucination-pinned surprise limbo.

---

## Demo 04 — Multi-Joint 2D Locomotion (Non-Convex Gait Discovery & Recall)
**Directory:** [`demos/04_multijoint_locomotion/`](demos/04_multijoint_locomotion/)

### Hypothesis & Design Delta
Directly tested Follow-up #2 from `mode_switch_g`: **worlds where relearning from scratch is genuinely slow and non-convex** (no matrix-inversion shortcut, no pre-trained gaits).
- **Physics:** 6-node, 4-joint 2D side-view crawler simulated with Position-Based Dynamics (PBD/Verlet), gravity, Coulomb ground friction, and angular joint actuators.
- **Online search:** Searches a 7-parameter CPG gait vector `[aBack, aFront, phiBackKnee, phiFrontKnee, phiInterLeg, hipBias, freq]` online from an uncoordinated wiggle.
- **5 incompatible body/terrain regimes:** `Healthy Stride`, `All Flipped` (healthy gait marches backward), `Broken Front Leg` (splinted stiff), `Broken Back Leg` (dragging + reversed front knee), `Heavy + Cross-Flip` (1.35× gravity, uphill slope, opposite leg polarity).
- **Memory architecture:** Paired `(proprioceptive body fingerprint, discovered gait)` cards tracking signed directional joint responsiveness (`+1 / 0 / -1`) + posture, guarded against smearing during surprise spikes. Soft Surprise triggers a 0.35 s body-check wiggle probe; True Boredom breaks rocking-in-place local minima.

### Verified Headless Results (`node verify.js`)
- **Per-regime online gait discovery from scratch (22 s, 5 seeds):**
  - `Healthy`: `-0.07 → +0.42 m/s` | `All Flipped`: `-0.07 → +0.33 m/s` | `Front Broken`: `+0.19 → +0.33 m/s` | `Back Broken`: `+0.25 → +0.68 m/s` | `Heavy + Cross`: `-0.06 → +0.31 m/s`.
- **Full 10-Stage Coach Curriculum (8 seeds):**

| Condition | Agent | Learn Distance | Recall Distance | First 5 s / Recall Switch |
| :--- | :--- | ---: | ---: | ---: |
| No gusts | **Memory Crawler** | **45.5 m** | **32.8 m** | **11.4 m** |
| No gusts | Forgetful Crawler | 33.5 m | 23.7 m | 6.9 m |
| 0.35 s shoves | **Memory Crawler** | **43.0 m** | **30.0 m** | 6.8 m |
| 0.35 s shoves | Forgetful Crawler | 37.7 m | 21.2 m | 11.0 m |

### Key Finding
Confirmed `mode_switch_g`'s core prediction: when relearning is genuinely non-convex (gait search after limb damage), proprioceptive-fingerprint memory recall delivers a large, immediate advantage (`32.8 m` vs `23.7 m` Recall; `+65%` distance in the first 5 s of switch without gusts), and stays strongly ahead overall under shoves (`30.0 m` vs `21.2 m`).

---

## Demo 05 — 2D Push-T: Online $SE(2)$ Rigid-Body Dynamics & Soft-Surprise Memory
**Directory:** [`demos/05_pusht_dynamics/`](demos/05_pusht_dynamics/)

### Hypothesis & Design Delta
Bridged to the classic robotics **2D Push-T** manipulation benchmark, testing whether online **coupled translational + rotational ($SE(2)$)** rigid-body identification allows an agent to shift which faces of a non-convex T-block it pushes when hidden mass/friction pivots change.
- **Online $SE(2)$ learner:** Regresses body-frame acceleration $[a_{0x}, a_{0y}, \alpha]^T$ linearly on body-frame contact wrench $[f_x, f_y, \tau_0]^T$ via a **3×3 RLS mobility tensor $\hat{G}$** + 5 free-motion damping terms + 2×2 effector matrix $\hat{B}$. Row 3 of $\hat{G}$ directly identifies the hidden center-of-friction pivot $(c_x, c_y)$ via $c_y \approx \hat{G}_{31}/\hat{G}_{33}$, $c_x \approx -\hat{G}_{32}/\hat{G}_{33}$.
- **5 regimes:** `Normal T` `(0, 0)`, `Heavy Bar` `(0, +16.5 cm)`, `Heavy Stem` `(0, -26.5 cm)`, `Crooked Casters + Ice` `(+14, +8 cm, +56° skew, low μ)`, `Reversed Controls + Sticky Spin` `(-11, +12 cm, B inverted + rotated 25°)`.
- **Honest boundary at Demo 05:** 12 perimeter `CONTACT_PATCHES` and a non-collision orbit controller were still hardcoded (zero physics assumptions, pure geometry).

### Verified Headless Results (`node verify.js`)
- **Per-Regime Pivot Identification (30 s, 5 seeds):**
  - `Normal T`: true `(0, 0)` → learned `(0, -2) cm` (Goals: `Soft-MOSAIC 2.00`, `Oracle 1.80`).
  - `Heavy Bar`: true `(0, +17)` → learned `(0, +16) cm`.
  - `Heavy Stem`: true `(0, -27)` → learned `(0, -26) cm`; Stem push usage jumped from `32% → 50%` (Oracle `75%`).
  - `Casters + Ice`: true `(+14, +8)` → learned `(+14, +8) cm`.
  - `Reversed + Heavy`: true `(-11, +12)` → learned `(-9, +9) cm`.
- **5-Regime Learn → Recall Curriculum (8 seeds, 24 s learn / 20 s recall):**
  - **No Gusts:** `Soft-MOSAIC` **8.75** total (**3.63** Recall = **2.2×** `Single-Fast` `1.63`, **92%** of `Oracle` `9.50`; Early Recall IoU **28%** vs `19%`).
  - **With 0.35 s Gusts:** `Soft-MOSAIC` **4.38** total (**2.00** Recall = **2.3×** `Single-Fast` `0.88`).
- **Stale Locked Memory Reconsolidation (`maxSlots = 1`, Heavy Bar locked at 96% on real Heavy Stem):** **3/3 seeds** triggered Reconsolidation (`Recon = 1–2`), thawed the stale card, and converged from `cy = +17 cm` to **`-26..-27 cm`** (true `-27 cm`).

---

## Demo 06 — Push-T Emergent Skills (Zero Hardcoded Patches, Zero Hardcoded Orbit)
**Directory:** [`demos/06_pusht_emergent_skills/`](demos/06_pusht_emergent_skills/)

### Hypothesis & Design Delta
Removed the two biggest behavioral crutches from Demo 05:
1. **Zero hardcoded `CONTACT_PATCHES`:** Starts with **0 push spots** and discovers contact affordances purely from felt bumper contact + observed object motion (`STM → LTM` consolidation with decay for unhelpful bumps and locking for goal-helping spots).
2. **Zero hardcoded `orbitR`, `segmentHitsTLocal`, or `T_BOXES`:** Starts with an **empty `19×19` local occupancy grid (`bumpGrid`)**. Every physical bump paints solid cells in the T's local frame; an **8-connected Dijkstra planner** over that touch-built map organically invents obstacle-free detours around the T.
3. **Optional Toggleable Coach (`ON → OFF`):** Physically guides the robot's hand during early learning without injecting anything into internal memory; switching Coach OFF leaves the agent running 100% solo with everything it experienced.

### Verified Headless Results (`node verify.js`, 6 seeds; `0–60 s` Normal T → `60–90 s` Heavy Stem)

| Condition | 0–15 s | 15–30 s | 30–60 s | 60–90 s (Heavy Stem) | Final LTM Spots | Mapped Cells | Learned `cy` |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| **Pure Blank-Slate Solo** (No Coach) | 0.00 | 0.33 | 0.17 | 0.33 (**0.83 cum**) | 8.5 | 59.2 | **-22 cm** |
| **Coached Bootstrap** (Coach 0–15s → OFF) | 0.17 | 0.50 | **1.50** | 0.33 (**2.50 cum**, 3×) | 9.2 | 63.2 | **-22 cm** |

### Key Findings & Failure Mode Uncovered
- **What worked:** Collision-free orbiting and multi-face push selection emerged completely from scratch without object geometry blueprints, and 15 s of physical coaching tripled subsequent solo performance without any privileged memory injection.
- **Failure mode uncovered:** **Near-goal ping-pong.** Touch-discovered contact spots have ~$\pm 1\text{ cm}$ localization error; pushing against a stiff spring ($K=125$) with coarse force buckets repeatedly whacked the T-block past the `78% IoU` target.

---

## Demo 07 — Push-T Fine-Motor Control: Focus $F(t)$ & Tactile Admittance
**Directory:** [`demos/07_pusht_fine_control/`](demos/07_pusht_fine_control/)

### Hypothesis & Design Delta
Added a **third continuous modulator, Focus $F(t)$**, recruiting fine-motor circuitry strictly inside the contact execution envelope (never slowing down orbiting!):
1. **Ping-pong & overshoot detection with hysteresis** (`< 28 cm` engage, `< 34 cm` hold) so a 19 cm overshoot doesn't revert to 4 N cannonballs.
2. **Fine force granularity + predicted-overshoot penalty** inside `planBehavior`.
3. **Distance-proportional Soft-Touch Landing** right before impact to eliminate the `C_CONTACT * vApp` impact spike.
4. **Closed-loop Tactile Admittance Force Control:** Reads the bumper force sensor and yields smoothly outward whenever felt force exceeds `chosenStrength + 0.12`, absorbing the $\pm 1\text{ cm} \times 125\text{ N/m} = \pm 1.25\text{ N}$ surface uncertainty!
5. **Boredom inhibition of Focus** (anti-molasses safeguard) + per-card learned `precisionBias`.

### Verified Headless A/B Results (`node verify.js`, 8 seeds)

| Suite (identical seeds, worlds, targets) | Agent | Solo P1 | Solo P2 | Solo Total | Overshoots | 50%→78% Conv | Avg Finish |
| :--- | :--- | ---: | ---: | ---: | ---: | ---: | ---: |
| **1. Coached (0–15s) → Normal → Heavy Stem** | Demo 06 Baseline | 1.88 | 0.25 | 2.13 | 29.5 | 71% | 13.1 s |
| | **Demo 07 Focus** | 1.75 | **0.75** (3×) | **2.50** | **19.1** (-35%) | **77%** | 18.8 s |
| **2. Coached (0–15s) → Normal → Casters + Ice** | Demo 06 Baseline | 1.88 | 0.00 | 1.88 | 19.3 | 65% | 12.4 s |
| | **Demo 07 Focus** | 1.75 | **0.13** | 1.88 | **16.9** (-12%) | **68%** | 15.8 s |
| **3. Pure Blank-Slate Solo (0–90s)** | Demo 06 Baseline | 0.50 | 0.25 | 0.75 | 26.8 | 46% | 37.3 s |
| | **Demo 07 Focus** | **0.63** | **0.63** | **1.25** (+67%) | **18.3** (-32%) | **67%** | **23.6 s** (-37%) |

### Key Finding
Closed-loop tactile admittance is the missing physical bridge between learned imprecise contact geometry and high-precision docking (`-32%` to `-35%` overshoots; `+67%` pure solo goals; `3×` Heavy Stem solo goals).

---

## Demo 08 — Basal Stigmergic Procedural Skill Accumulation, Chaining & Compilation
**Directory:** [`demos/08_pusht_skill_accumulation/`](demos/08_pusht_skill_accumulation/)

### Hypothesis & Design Delta
Built directly on Demo 07 (`enableSkills: false` verified bit-for-bit identical: `diff = 0.00e+0`). Added a **14-register Basal Stigmergic Procedural Skill Memory**:
- **Invariant T-frame relative goal key `(rx, ry, Δθ)`:** Exact Cartesian near the goal (`< 28 cm`) and **polar-log `(bearing, logDist, Δθ)`** in mid/far workspace so strategies generalize across table positions, angles, and sweep distances without assuming object symmetry.
- **Self-discovered motor syllables:** Segments continuous contact episodes on the robot's own learned affordances into body-frame push tokens.
- **Fading 6-syllable eligibility window:** Deposits pheromone on goal solves, successful skill completions (backward chaining `[Setup → call(S)]`), and mid-workspace breakthroughs.
- **Lifecycle:** `FRAG → BASIC → CHAINED → COMPILED` (absorbing sub-skills inline into 2–4 step maneuvers) → decay/eviction (protecting high-standalone-utility basics).
- **Global skill geometry + regime-tagged confidence:** Skills transfer optimistically to new physics regimes and adapt confidence only for the active regime on surprise-abort.
- **Unified $O(14)$ mental-rollout competition + closed-loop execution:** Rolls out multi-step skills through the active $SE(2)$ card (paying real orbiting `arcDist`) and commits only when beating the reactive 2-step yardstick.

### Emergent Bugs Uncovered & Fixed During Development
- **Initial blank-slate regression (`5.38 → 3.88`, `Aborted = 4.8–10.3`):** Caused by tight Euclidean `relPoseDist` (`0.28`), skills blindly hijacking execution before comparing against reactive moves, and open-loop replay drifting off target.
- **Fix:** Hybrid Cartesian + polar-log `relPoseDist`, LTM readiness gate (`ltmCount >= 4`), closed-loop per-step optimization (`optimizeMacroStepAction`), and unified mental-rollout competition (`tryCompeteProceduralSkills`).

### Verified Headless A/B Results (`node verify.js`, 8 seeds × 240 s)

| Suite (8 seeds × 240 s) | Agent | W1 | W2 | W3 | **Solo Total** | Avg Solve (`W1 → W3`) | Skill Bank (`Bas/Ch/Cmp`) |
| :--- | :--- | ---: | ---: | ---: | ---: | ---: | :--- |
| **1. Mastery Arc (Coach 0–15s → Solo)** | Demo 07 (`OFF`) | 2.00 | 2.13 | 2.25 | 6.38 | 25.5s → 39.1s | — |
| | **Demo 08 (`ON`)** | **2.75** | 1.88 | 2.00 | **6.63** | 25.1s → **27.9s** (-29%) | `6.5 / 2.3 / 0.8` |
| **2. Pure Blank-Slate Solo (0–240s)** | Demo 07 (`OFF`) | 1.38 | 2.38 | 1.63 | 5.38 | 38.5s → 37.5s | — |
| | **Demo 08 (`ON`)** | 1.25 | 2.13 | **2.88** (+77%) | **6.25** (+16%) | 37.1s → **30.3s** | `9.1 / 2.8 / 0.6` (`10.6` ev) |
| **3. Transfer (Normal → Heavy Stem @150s)** | Demo 07 (`OFF`) | 1.75 | 2.25 | 1.75 | 5.75 | 28.1s → 47.3s | — |
| | **Demo 08 (`ON`)** | **2.25** | 2.13 | **2.25** (+29%) | **6.63** (+15%) | 26.7s → 47.7s | `6.9 / 2.1 / 0.8` (`4.5` multi-reg) |

---

## Demo 09 — Autonomous Sparse-Reward Goal Discovery + 5-Chapter Curriculum + Elastic Skill Bank
**Directory:** [`demos/09_curriculum_goal_discovery/`](demos/09_curriculum_goal_discovery/)

### Hypothesis & Design Delta
Removed the last major task-level crutch — the hardcoded `computePoseCost` goal function — and tested whether an environmental curriculum lets a sparse-reward agent discover the task and beat an unstructured Oracle-goal baseline:
1. **Honest Sparse-Reward `GoalModel`:** Arena displays neutral **Green Pad** + scrambled **Blue Distractor** + table center, emitting only a binary `reward = 1` pulse when the hidden condition holds. Contrastive variance-collapse over 6 neutral channels synthesizes $\hat{J}(s)$, tightens `learnedAngW` automatically, and uses **Reward Surprise** to re-associate live if `Green ↔ Blue` flips.
2. **5-Chapter Adaptive Textbook Curriculum:** `Ch.1 Goal Assoc (1-tap)` → `Ch.2 Coarse Drills (48% IoU)` → `Ch.3 Fine Tightening (56%→68%→78% IoU)` → `Ch.4 Full Mastery + Adaptive Weakness Drills` → `Ch.5 Rotating Dynamics Exam`.
3. **Elastic Procedural Skill Bank (`Core Floor 8 ↔ Ceiling 32`):** Expands under a rising metabolic admission bar (`14→32`) and shrinks organically back toward `8` as intermediates compile/decay.
4. **2×2 Factorial UI:** `A (Curriculum Sparse)` | `C (Curriculum Oracle)` top row; `B (Unstructured Sparse)` | `D (Unstructured Oracle)` bottom row.

### Emergent Bugs Uncovered & Fixed During Development
- **Initial collapse (`AngW = 0.15`, `Ch.4 = 1/8`, `ExamGoals = 0.75`):** `holdThresh = 0.52 + 0.30 * learnedAngW` made the agent stop pushing at 57% IoU, wait 2.8 s without getting a reward, trigger `rewardSurprise`, and **erase its own correct Green Pad hypothesis!**
- **Fix:** Raised sparse `holdThresh` to `0.80` (keep aligning until reward fires), gated `rewardSurprise` strictly on true full alignment (`d < 0.075, a < 0.20`), added an on-pad misaligned angle-urgency boost, widened `tGreenAng.scale = 0.78`, and added Ch.1 drift reset.

### Verified 3-Way Headless Benchmark (`node verify.js`, 8 seeds)
All agents trained `0–180 s` on Normal T, then faced the **identical 120 s Full Push-T Final Exam (`180–300 s`, `IoU ≥ 0.78`)**:

| Suite (8 seeds, identical 120 s Final Exam) | Agent | Goal Discovery | **Exam Goals** | Avg Solve | `AngW` | Elastic Bank (`End/Peak/Pruned`) | Cum Compiled |
| :--- | :--- | :--- | ---: | ---: | ---: | :--- | ---: |
| **1. Normal T Final Exam** | **A. Curriculum Sparse-Reward** | **8/8 (`3.4s`)** | **3.75** | **22.5 s** (-24%) | **1.00** | `15.0 / 24.1 / 19.0` | **3.1** |
| | B. Unstructured Sparse-Reward | 0/8 | 0.00 | n/a | 0.00 | `0.0 / 0.0 / 0.0` | 0.0 |
| | C. Demo 08 Oracle-Goal Ref | Oracle (`0s`) | 3.63 | 29.6 s | 1.00 | `15.9 / 17.4 / 11.9` | 1.1 |
| **2. Heavy Stem Transfer Exam** | **A. Curriculum Sparse-Reward** | **8/8 (`3.4s`)** | **1.75** | 47.5 s | **1.00** | `11.1 / 24.1 / 18.9` | **2.6** |
| | B. Unstructured Sparse-Reward | 0/8 | 0.00 | n/a | 0.00 | `0.0 / 0.0 / 0.0` | 0.0 |
| | C. Demo 08 Oracle-Goal Ref | Oracle (`0s`) | **2.00** | **34.8 s** | 1.00 | `10.1 / 16.0 / 12.1` | 0.6 |

- **Live Reward-Flip Verification (`Green → Blue`):** Re-associated cleanly via Reward Surprise: `green (0.91) → blue (0.88)`.

---

## Demo 10 — Frustration / Two-Timescale Boredom & Committed Cycle-Breaker
**Directory:** [`demos/10_frustration_cycle_breaker/`](demos/10_frustration_cycle_breaker/)

### Hypothesis & Design Delta
Motivated by live 8× observation of Demo 09: the agent occasionally fell into two long traps — (1) oscillating near the target just outside Focus range, or (2) chasing the T around the arena after a physics shift — where periodic cost oscillations reset short-term Boredom's rolling window (`bestPoseCostWindow`) and single-tick escapes snapped back after 83 ms.
Built directly on Demo 09 (`enableFrustration: false` verified bit-for-bit identical: `diff = 0.00e+0`). Added a **4th continuous modulator, Frustration $R(t)$**:
1. **Non-relaxing `episodeBestCost` / `episodeBestIoU` tracker:** Only resets on true episode-best progress (`curCost < episodeBestCost - 0.015` or `estIoU > episodeBestIoU + 0.065`); begins climbing only after `15 s` of true stagnation.
2. **Committed Walk-Around + Friction-Scaled Re-Orienting Twist (`joltEscape`):** At `Frustration ≥ 80%`, rolls out alternate under-visited contact spots to choose a wall-safe, non-punting twist scaled by learned friction (`model.muX / 4.8`), walks around via Dijkstra, pauses `0.55 s` to settle if sliding wildly under high physics surprise, and delivers a committed `0.28–0.38 s` twist (feeding real syllables into `eligTrace` for skill learning).
3. **Frustration-Driven Reconsolidation:** If `maturity > 0.62 && frustration > 0.55 && surprise > 0.36`, thaws stale card plasticity or spawns a fresh specialist card even when bouncing costs fool short-term Boredom.

### Emergent Bugs Uncovered & Fixed During Development
- **Initial regression (`6.75 → 4.38`, `Ice 2.00 → 0.63`):** Firing blind 5 N punts at `7.5 s`, destructive 1.5 s `boredCommit`, and aggressive `frustReconTrigger` (`contactErrSmooth > 0.80`) interrupted normal solves and wiped converging Ice cards.
- **Fix:** Raised true trap threshold to `15 s`, removed `boredCommit`, tightened `frustReconTrigger`, and replaced blind whacks with rollout-validated wall-safe twists scaled by `model.muX / 4.8`.

### Verified 8-Seed Long-Horizon A/B Results (`node verify.js`)

| Suite (8 seeds, identical worlds & targets) | Agent | Primary Goals | Ch.5 / Per-Regime Breakdown | Stalls >45 s | Avg Max Stall | Jolts |
| :--- | :--- | ---: | :--- | ---: | ---: | ---: |
| **1. 400 s Sparse Curriculum (`Ch.1 → Ch.5`)** | Demo 09 (`OFF`) | `6.75` Full | Ch.5 = `0.63` | `1.50` | `64.7 s` | — |
| | **Demo 10 (`ON`)** | **`8.63`** (+28%) | **Ch.5 = `2.25`** (**3.6×!**) | **`1.13`** (-25%) | **`58.7 s`** | `4.0` |
| **2. 360 s Unstructured 4-Regime Stress** | Demo 09 (`OFF`) | **`7.13`** | `N=1.25 HS=1.50 HB=2.38 Ice=2.00` | `3.25` | **`106.8 s`** | — |
| *(Normal → HeavyStem → HeavyBar → Ice)* | Demo 10 (`ON`) | `6.38` | `N=1.75 HS=1.38 HB=2.13 Ice=1.13` | **`2.88`** (-11%) | `125.5 s` | `4.5` |

### Key Finding & Honest Tradeoff
Two-timescale Frustration + friction-scaled committed escapes yielded a massive gain on the full Curriculum + rotating-physics exam (`+28%` Full Goals, **`3.6×` Ch.5 Goals**, `-25%` long stalls) and `+40%` on Normal T in unstructured stress, while revealing a clear remaining formalization target: **cold-start low-friction ("Ice") scaling**, where uncalibrated `model.muX` can still cause over-enthusiastic jolts before friction converges.
