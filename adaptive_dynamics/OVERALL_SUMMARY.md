# Overall Summary — Adaptive Dynamics Series (Demos 01–10)

## 1. Executive Thesis & Origin

This 10-demo experimental series began by testing the three open follow-up conclusions left at the end of [`CorelliaLab/mode_switch_g`](https://github.com/CorelliaLab/mode_switch_g):

1. **Replace hard discrete mode-switch alarms with soft, continuous surprise modulation** (eliminating the gust false-alarm vs. missed-shift squeeze).
2. **Test worlds where relearning from scratch is genuinely slow, coupled, or non-convex** (multi-joint locomotion and coupled $SE(2)$ non-convex rigid-body manipulation rather than simple 2D point-tracking).
3. **See how far online dynamics identification + planning can go toward emergent, demonstration-free skill acquisition** — removing hardcoded patches, hardcoded collision/orbit routines, hardcoded goal formulas, and fixed motor scripts one layer at a time.

By **Demo 10**, a single lightweight, real-time ($60\text{ Hz}$, pure JS, zero neural networks, zero offline RL, zero demonstrations) embodied agent starting from a **blank slate** can:

- Discover **which environmental cue corresponds to sparse binary rewards** (rejecting scrambled distractors) and synthesize its own internal cost function $\hat{J}(s)$ in **3.4 s** (8/8 seeds) under Chapter 1 shaping — and re-associate live if the rewarding pad flips (`Green ↔ Blue`).
- Build its own **local obstacle geometry map** (`19×19` touch-painted occupancy grid) by literally bumping into the T-block, and invent collision-free detours around it via 8-connected Dijkstra.
- Discover its own **pushable contact affordances** (`STM → LTM`) purely from felt bumper contact and observed object displacement.
- Identify **coupled $SE(2)$ rigid-body physics online** (3×3 body-frame mobility tensor $\hat{G}$ + 2×2 effector matrix $\hat{B}$), recovering hidden off-center friction/mass pivots to **~1–2 cm** across 5 dynamical regimes, archiving specialist cards (`Soft-MOSAIC`), recalling them on revisits, and **reconsolidating** stale locked cards when physics diverge.
- Modulate its own behavior continuously via a **quartet of homeostatic internal drives** — **Surprise $S(t)$**, **Boredom $B(t)$**, **Focus $F(t)$**, and **Frustration $R(t)$** — coupling fine-motor closed-loop **tactile admittance force control** near the goal with committed, friction-scaled **walk-around cycle-breaking escapes** when trapped in limit cycles.
- Segment its own motor experience into reusable **procedural skill macros** inside an **Elastic Stigmergic Skill Bank (Floor 8 ↔ Ceiling 32)** that chains (`[Setup → call(S)]`), compiles multi-step maneuvers inline, competes against reactive planning via $O(N)$ mental rollouts, and transfers geometry optimistically across physics regimes.

Most notably, in **Demo 09's standardized 120 s Full Push-T Final Exam**, the **sparse-reward, curriculum-trained blank-slate agent** (`3.75` goals, `22.5 s` avg solve) **outperformed an unstructured Oracle-goal agent** given the exact ground-truth pose cost from $t=0$ (`3.63` goals, `29.6 s` avg solve, `-24%` solve time) — while an unstructured sparse-reward agent scored `0/8` goal discoveries and `0.00` goals.

---

## 2. Quantitative Progression Across Demos 01–10

All metrics below are verified headless multi-seed averages from each demo's deterministic `verify.js` script.

| Demo | Core Capability Added | Key Headless Benchmark Result (Verified) |
| :--- | :--- | :--- |
| **01** | Soft-MOSAIC continuous surprise + emergent 2D pushing MPC | 10-stage Curriculum (8 seeds): No gusts **8.88 Learn / 5.63 Recall** (vs Single-Fast `4.88 / 2.50`); Gusts **6.88 / 5.38** (vs `5.88 / 3.75`). |
| **02** | Continuous Boredom $B(t)$ meter + novelty escape | Stuck-trap escape: Demo 01 `0` goals (frozen 15s) → Demo 02 **`2` goals** (first in `2.30 s`). Curriculum Recall **`7.00`** (vs `5.88`), crashes/goal **`1.32`** (vs `2.47`). |
| **03** | Decoupled True Boredom + Memory Reconsolidation + Ridge Shrinkage | Surprise-limbo jitter trap: Demo 02 `0` goals → Demo 03 **`2` goals** (`2.12 s`). Zero-surprise corner trap **4× faster** (`2.02 s` vs `8.32 s`). Recall **`7.75`** (vs `6.75`). |
| **04** | Multi-joint 4-DOF PBD crawler + non-convex CPG gait memory | Online discovery across 5 incompatible body/injury regimes (`-0.07 → +0.42 m/s` Healthy, `+0.25 → +0.68 m/s` Broken Back). 10-stage Recall **`32.8 m`** vs Forgetful `23.7 m` (first 5s: **`11.4 m`** vs `6.9 m`). |
| **05** | 2D Push-T + online $SE(2)$ mobility tensor $\hat{G}$ + pivot ID | Recovers hidden pivots to ~1–2 cm across all 5 regimes. Curriculum Recall **`3.63`** (**2.2×** Single-Fast `1.63`, **92%** of Oracle total `8.75/9.50`). Stale locked reconsolidation **3/3 seeds** (`+17 cm → -26..-27 cm`). |
| **06** | Zero hardcoded patches or orbit: touch `bumpGrid` + Dijkstra + STM→LTM spots + Coach | Pure Blank-Slate Solo **`0.83`** goals (`8.5` LTM, `59.2` cells, `cy = -22 cm` on Heavy Stem); 15s Coached Bootstrap → Solo **`2.50`** goals (3× Solo). |
| **07** | Focus $F(t)$ modulator + soft-touch landing + closed-loop tactile admittance | Coached Normal→HeavyStem: Solo **`2.50`** vs `2.13` (HeavyStem **3×**, `0.75` vs `0.25`), Overshoots **`-35%`**. Pure Solo: **`+67%`** goals (`1.25` vs `0.75`), Finish time **`-37%`** (`23.6s` vs `37.3s`). |
| **08** | 14-slot Basal Stigmergic Skill Bank (polar-log keys, chaining, compilation, rollout competition) | 240s A/B (8 seeds): Coached Late AvgSolve **`-29%`** (`27.9s` vs `39.1s`); Pure Solo **`+16%`** (`6.25` vs `5.38`, W3 **`+77%`**); Normal→HeavyStem **`+15%`** (`6.63` vs `5.75`, HeavyStem **`+29%`**). |
| **09** | Sparse-reward `GoalModel` + 5-Chapter Adaptive Curriculum + Elastic Skill Bank (`8↔32`) | Identical 120s Final Exam (8 seeds): Curriculum Sparse-Reward **`8/8` GoalDisc (`3.4s`)**, **`3.75` Exam Goals**, **`22.5s`** avg solve vs Unstructured Sparse `0.00` (`0/8`) vs Demo 08 Oracle-Goal `3.63` (`29.6s`). |
| **10** | Frustration $R(t)$ (non-relaxing episode best) + friction-scaled committed `joltEscape` + Frustration Reconsolidation | 400s Sparse Curriculum (8 seeds): Full Goals **`8.63`** vs Demo 09 `6.75` (**`+28%`**), **Ch.5 Goals `2.25` vs `0.63` (`3.6×`)**, Stalls >45s **`-25%`**. Tradeoff on cold-start Ice in Suite 2 (`1.13` vs `2.00`). |

---

## 3. Seven Cross-Cutting Scientific Findings

### Finding 1: Soft continuous modulation breaks the discrete alarm vs. gust tradeoff
In `mode_switch_g`, hard change-point alarms suffered an irreducible squeeze between gust false alarms and missed mild regime shifts. Replacing the binary switch with Huber-clipped prediction errors feeding **soft responsibility weights** plus a **continuous Surprise $S(t) \in [0,1]$** let specialist memory cards absorb 0.35 s gusts smoothly while still doubling recall performance over fast single learners in both 2D pushing (Demo 01) and $SE(2)$ Push-T (Demo 05: `2.2×–2.3×` Recall goals).

### Finding 2: Structured low-dimensional physics ($SE(2)$ mobility) generalizes dramatically faster than model-free policy search
Because rigid-body planar contact acceleration is linear in body-frame contact wrench $[f_x, f_y, \tau_0]^T$, a 9-parameter RLS mobility tensor $\hat{G}$ (plus 5 free-motion damping terms and 4 effector gains) recovers hidden weight/friction pivots within ~2 seconds of contact. Separating **physics identity** (dynamics cards) from **object geometry** (touch occupancy grid) and **task strategy** (procedural skills) means a single learned skill bank or affordance map transfers immediately across radically different friction/weight regimes as soon as $\hat{G}$ updates.

### Finding 3: Open-loop gentle force control fails under learned geometry; closed-loop tactile admittance is mandatory
When contact patches are self-discovered by touch rather than hardcoded (Demo 06), surface localization has ~$\pm 1\text{ cm}$ noise. Against a stiff contact spring ($K_{\text{contact}} = 125\text{ N/m}$), $\pm 1\text{ cm}$ creates $\pm 1.25\text{ N}$ of uncontrolled impact force — ruining open-loop "gentle taps." Adding **distance-proportional soft-touch landing** plus **closed-loop bumper-force admittance** (yielding outward whenever felt force exceeds `chosenStrength`) cut overshoots by 32–35% and tripled Heavy Stem solo scores (Demo 07).

### Finding 4: Homeostatic coupling across multiple timescales is required to avoid attractor traps
Every single-modulator design hit a distinct pathology that required a complementary, decoupled drive:
- **Surprise alone** stalled in zero-surprise local minima (Demo 01 → solved by **Boredom**, Demo 02).
- **Surprise-suppressed Boredom** got reward-hacked by "surprise limbo" where a stale card hallucinated free drift (~52% static surprise suppressed Boredom to 0%) (Demo 02 → solved by **decoupled True Boredom + Memory Reconsolidation**, Demo 03).
- **Ballistic MPC + Boredom** ping-ponged across tight tolerances (`78% IoU`) (Demo 06 → solved by **Focus $F(t)$**, with **Boredom inhibiting Focus** so fine pushes cannot turn into molasses stalls, Demo 07).
- **Short-horizon rolling Boredom** was fooled by periodic limit cycles (rocking back and forth or chasing the T around the arena), and 1-tick reactive escapes suffered 83 ms snap-back amnesia (Demo 09 → solved by **non-relaxing Frustration $R(t)$ + committed, friction-scaled `joltEscape`**, Demo 10).

### Finding 5: Procedural skills only help when keyed invariantly, gated by competence, and forced to compete via mental rollout
Early Demo 08 prototypes *regressed* blank-slate performance (`5.38 → 3.88`) because Euclidean keys were too narrow, skills hijacked execution before checking if reactive moves were better, and open-loop replay drifted off target. Three principles flipped this into a `+16%` to `+77%` late-stage gain:
1. **Hybrid invariant keys** in the T-block's own frame: exact Cartesian near the goal (`< 28 cm`) and **polar-log `(bearing, logDist, Δθ)`** in the mid/far workspace.
2. **Unified $O(N)$ mental-rollout competition**: matching skills simulate `Step 0 → Step 1 → Step 2` through the active $SE(2)$ card (paying real Dijkstra/arc orbit distance) and only commit if they beat the reactive 2-step yardstick.
3. **Closed-loop step execution** toward the next step's entry basin, plus **global skill geometry with per-regime confidence** so strategies transfer across physics changes without corrupting source-regime memory.

### Finding 6: Sparse-reward goal discovery and structured curriculum shaping are deeply synergistic
Without hardcoded `computePoseCost`, an unstructured agent wandering in full random Push-T never accidentally aligns a T-block to `78% IoU` (`0/8` seeds discovered the goal). Simply staging **environmental curriculum progression** — without injecting anything into the agent's internals — allowed contrastive variance-collapse over 6 neutral sensory channels to discover the rewarding pad in `3.4 s` (`8/8` seeds), learn orientation precision (`AngW = 1.00`) as Chapter 3 tightened tolerances, and build a cleaner compiled skill bank (`3.1` vs `1.1` cumulative compiled skills) that beat even an unstructured Oracle-goal agent on an identical Final Exam (Demo 09).

### Finding 7: Elastic skill capacity outperforms rigid memory budgets during multi-chapter learning
A fixed 14-register bank thrashes during rapid early exploration or multi-regime expansion, while an unbounded bank balloons linearly. Giving the bank a **protected Core Floor (8)** and an **elastic Ceiling (32)** governed by a **rising metabolic admission bar (`14 → 32`)** and **organic decay/pruning of absorbed intermediates** let the bank spike naturally to ~24 skills during Chapters 2–3 drills and prune organically back down to ~11–15 high-utility skills by the Final Exam (`~19` pruned).

---

## 4. Honest Boundaries, Assumptions & Remaining Limitations

To preserve strict scientific rigor for formalization, here is **everything still given to the agent** and **every known limitation** at Demo 10:

### What Is Still Given (Embodiment & Perception Boundary)
1. **Clean 2D overhead state observables:** The agent observes object pose `(tx, ty, theta)`, pusher pose `(px, py)`, velocities, felt 2D bumper contact force `(fx, fy)`, and landmark poses (`greenPad`, `bluePad`). There is no raw-pixel vision encoder or partial occlusion.
2. **Rigid-body $SE(2)$ parametric model class:** The agent knows to regress acceleration linearly on body-frame wrench $[f_x, f_y, \tau_0]^T$ and velocity (a physics inductive bias, though all 18 parameters are learned online from scratch).
3. **Neutral sensory channel schema:** In Demo 09–10, `GoalModel` does not know *which* landmark or feature is rewarded, nor the reward threshold, nor the cost formula — **but** it is given 6 pre-extracted geometric feature channels (`T↔Green Pos/Ang`, `T↔Blue Pos/Ang`, `Bot↔Green`, `T↔Center`).
4. **Basic innate reflexes:** A "curious poke" reflex (approach and poke an object from an unexplored angle when no affordance predicts progress) and an internal Dijkstra pathfinder over its own touch-built occupancy grid.
5. **External environmental shaping:** Sparse-reward discovery (`8/8`) relies on the **environment** presenting Chapter 1 proximity shaping (1-tap easy trials) rather than dumping a blank-slate agent straight into random `78% IoU` Push-T (where it gets `0/8`).

### Known Limitations & Honest Tradeoffs
1. **Cold-start low-friction ("Ice") jolt tradeoff (Demo 10 Suite 2):** When an agent with an uncalibrated, cold-start physics card hits **Casters + Ice** (`μ = 0.72`) in unstructured stress testing, a committed Frustration jolt can overshoot before `model.muX` has fully converged (`Ice: 2.00 → 1.13`, dragging Suite 2 total `7.13 → 6.38`), even though it gave `+28%` overall and `3.6×` Ch.5 goals under Curriculum training (`6.75 → 8.63`). **Takeaway:** Friction scaling of committed escapes needs uncertainty-aware damping when `model.muX` variance is still high.
2. **Single-object planar manipulation:** The occupancy grid (`19×19`) and affordance memory live in a single object's rigid body frame. Multi-object clutter, articulated objects, or 3D contact mechanics are untested.
3. **No pre-registered held-out seed separation yet:** Unlike `mode_switch_g` (which froze tuning on seeds 101–110 before running held-out seeds 1–30), Demos 01–10 were exploratory prototypes verified on 6–8 deterministic seeds during iterative development. **Formalization must separate tuning seeds from held-out evaluation seeds and run larger sample sizes (e.g., 30–50 seeds with paired 95% CIs).**
4. **Wall/corner physics interaction:** Because `bumpGrid` is object-centric (T-frame), arena walls are handled via world-frame safety bounds rather than a unified world+object spatial map; tight corner-pin traps remain the primary source of remaining >45 s stalls.

---

## 5. Recommendations for Formalization

When moving this research into a dedicated formal repository/paper:

1. **Pre-register a clean factorial ablation suite** on 30+ held-out seeds (separate from tuning seeds) isolating each module cleanly using bit-for-bit parity toggles (already proven for `enableFocus`, `enableSkills`, `enableFrustration`):
   - Dynamics: `Single-Fast RLS` vs. `Soft-MOSAIC` vs. `Soft-MOSAIC + Reconsolidation`
   - Control: `Open-Loop Push` vs. `+ Focus & Closed-Loop Admittance`
   - Memory: `Reactive 2-Step MPC` vs. `+ Elastic Stigmergic Skill Bank`
   - Drives: `Surprise` vs. `+ True Boredom` vs. `+ Focus` vs. `+ Two-Timescale Frustration`
   - Goal & Shaping: `Unstructured Sparse` vs. `Curriculum Sparse` vs. `Curriculum Oracle` vs. `Unstructured Oracle`
2. **Formalize the mathematics of the four-modulator dynamical system:** Write down the exact coupled ODEs/discrete-time updates for $(S_t, B_t, F_t, R_t)$, analyze fixed points and limit-cycle escape conditions, and prove why the non-relaxing progress envelope breaks periodic Boredom limit cycles.
3. **Resolve the uncertainty-aware Ice escape tradeoff:** Scale `joltEscape` force by both learned friction $\hat{\mu}_x$ *and* estimator confidence (RLS covariance trace) so uncalibrated low-friction regimes trigger gentle exploratory twists rather than slides.
4. **Test true dynamical-regime generality:** Add adversarial out-of-distribution tests — e.g., novel non-T object geometries (L-block, U-hook, asymmetric crank) with zero code changes to verify that touch-grid + STM→LTM affordances + $SE(2)$ mobility + procedural skills generalize across *shape* as well as *physics*.
5. **Compare against modern baselines:** Benchmark sample efficiency (seconds of real-time interaction to reach 78% IoU + regime transfer) against online model-based RL / Dreamer-style or SAC-from-scratch baselines in the exact same 2D Push-T physics engine.
