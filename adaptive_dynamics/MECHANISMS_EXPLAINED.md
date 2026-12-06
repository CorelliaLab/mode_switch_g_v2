# Plain-Language Guide to the Agent's Mechanisms

This document explains, in simple terms, **every mechanism** employed by the full Demo 10 agent ([`demos/10_frustration_cycle_breaker/sim.js`](demos/10_frustration_cycle_breaker/sim.js)), **why it exists** (what breaks without it), and **how it improves performance**.

At its core, the agent has **no pre-trained neural network, no offline RL policy, no demonstrations, and no hardcoded instructions for how to push a T-block**. Instead, it separates **five distinct kinds of knowledge** that change at different speeds — *What is the goal?*, *What shape is the object?*, *How does the physics respond?*, *What multi-step maneuvers work?*, and *How am I doing right now?* — and wires them together in a real-time ($60\text{ Hz}$) control loop.

---

## 1. Online $SE(2)$ Rigid-Body Physics Identification
**Code:** [`updateSlot`](demos/10_frustration_cycle_breaker/sim.js#L904), [`rlsUpdate3`](demos/10_frustration_cycle_breaker/sim.js#L809), [`rlsUpdate2`](demos/10_frustration_cycle_breaker/sim.js#L794)

### How it works in simple language
Whenever the robot pushes the T-block, it feels the contact force $(f_x, f_y)$ on its bumper and sees how the T-block accelerates in $(x, y, \theta)$. Because planar rigid-body physics is linear in the contact wrench $[f_x, f_y, \tau_0]^T$ (force and torque expressed in the T-block's own body frame), the robot maintains a tiny online least-squares table (Recursive Least Squares, RLS):
- **Effector matrix $\hat{B}$ (2×2):** Which way do *my own motors* accelerate me? (Handles inverted or rotated controls.)
- **Free-motion damping ($\hat{\mu}_x, \hat{\mu}_y, \hat{\mu}_\omega, \hat{d}_{x\omega}, \hat{d}_{y\omega}$):** How slippery or sticky is the floor when the T slides on its own?
- **Contact mobility tensor $\hat{G}$ (3×3):** When I push here with force $(f_x, f_y)$ and leverage $\tau_0$, how does the T slide and spin?

Remarkably, the third row of $\hat{G}$ automatically reveals **hidden off-center weights or sticky feet** $(c_x, c_y)$ inside the T-block — because pushing above a heavy stem spins the T opposite to pushing below a heavy crossbar.

### How it helps performance
- **Instant physical adaptation (~2 seconds):** Instead of re-learning a manipulation policy from scratch when physics change, updating 18 linear numbers lets the exact same planner immediately predict that pushing the crossbar now swings the T wildly, so it spontaneously switches to pushing the heavy stem instead.
- **Huber clipping** prevents a single crazy gust or wall bounce from corrupting the physics table.

---

## 2. Soft-MOSAIC Specialist Memory Cards & Reconsolidation
**Code:** [`createSlot`](demos/10_frustration_cycle_breaker/sim.js#L836), [`predictSlotErrors`](demos/10_frustration_cycle_breaker/sim.js#L875), [`blendModel`](demos/10_frustration_cycle_breaker/sim.js#L1290), [`learnAgent`](demos/10_frustration_cycle_breaker/sim.js#L2045)

### How it works in simple language
Instead of keeping only one physics notebook that gets overwritten every time the world changes, the agent keeps a **shelf of specialist physics cards** (up to 6 slots):
- Every card continuously predicts what the robot and T-block *should* do next.
- Cards with lower recent prediction error get higher **soft responsibility weights** (`w_i`), so the active mental simulator (`blendModel`) is a smooth weighted blend rather than a brittle hard switch.
- Once a card has seen enough clean contact data (`maturity`), its learning rate slows down so it becomes **Locked** (protected from being smeared by random gusts).
- If the world changes into something none of the archived cards can explain, a fresh working card is spawned — without erasing old cards. When an earlier world returns, its archived card snaps back to high responsibility immediately.
- **Memory Reconsolidation:** If a Locked card ever turns out to be subtly stale or hallucinating (high **Surprise** combined with high **Boredom** or **Frustration**), its lock temporarily thaws so it repairs itself in place instead of staying broken forever.

### How it helps performance
- **2.2×–2.3× higher Recall scores** than a single fast continuous learner when revisiting earlier physics regimes (Demo 05).
- **Gust immunity:** Brief 0.35 s wind gusts don't trigger destructive mode switches or wipe out locked knowledge.
- **Self-healing memory:** Stale locked cards converge cleanly to new hidden pivots (`+17 cm → -26 cm`, 3/3 seeds in Demo 05).

---

## 3. Touch-Built Local Occupancy Grid (`bumpGrid`) & Emergent Dijkstra Detours
**Code:** [`updateLearnedBumpGrid`](demos/10_frustration_cycle_breaker/sim.js#L700), [`planPathOnLearnedGrid`](demos/10_frustration_cycle_breaker/sim.js#L733)

### How it works in simple language
The robot is **not** given the shape of the T-block or a hardcoded "orbit around the T" rule. Instead, it starts with an empty **19×19 grid** attached to the T-block's own frame:
- Wherever the robot moves freely without feeling a bump, it marks those grid cells as **empty air**.
- Whenever its bumper feels a contact force, it paints the cell right in front of its bumper as **solid obstacle**.
- Whenever the robot wants to reach a push spot on the far side of the T-block, it runs a tiny **8-connected Dijkstra shortest-path search** across its own touch-painted grid.

### How it helps performance
- **Zero hardcoded geometry:** Early on, the robot literally bumps into the T a few times, maps out the T's silhouette by touch (~60 solid cells within 30 s), and naturally invents smooth, collision-free detours around the arms and stem.
- **Shape-general:** Because the grid is learned purely from touch, the same mechanism would automatically map an L-block, U-hook, or cross without changing a line of code.

---

## 4. STM → LTM Contact Affordance Discovery (Self-Discovered Push Spots)
**Code:** [`updateAffordances`](demos/10_frustration_cycle_breaker/sim.js#L1321), [`startCuriousPoke`](demos/10_frustration_cycle_breaker/sim.js#L2302)

### How it works in simple language
The robot starts knowing **zero places to push** (`affordances = []`).
- If it doesn't know any push spot that helps move the T toward the goal, an innate **Curious Poke** reflex walks up to the T from an unexplored direction and gently nudges it.
- Every time a bump actually moves the T-block, the robot records that body-frame spot + surface normal `(rx, ry, nx, ny)` into **Short-Term Memory (STM)**.
- Spots that repeatedly help reduce goal cost consolidate into **Long-Term Memory (LTM)**; useless or noisy bumps decay away.

### How it helps performance
- Replaces hardcoded `CONTACT_PATCHES` with ~8–10 self-discovered push handles around the T's crossbar, armpits, and stem.
- Works seamlessly with an optional external **Coach**: if a human or script physically guides the robot's hand for 15 seconds, the robot experiences those good push spots naturally through its own bumper and promotes them to LTM — tripling subsequent solo performance without any privileged memory injection (Demo 06).

---

## 5. The Modulator Quartet: Surprise, Boredom, Focus, and Frustration
**Code:** [`learnAgent`](demos/10_frustration_cycle_breaker/sim.js#L2045), [`updateFocusModulator`](demos/10_frustration_cycle_breaker/sim.js#L1987), [`planBehavior`](demos/10_frustration_cycle_breaker/sim.js#L2485)

Rather than hand-coding `if/else` state machines for every edge case, the agent regulates its own behavior using **four continuous, homeostatic internal drives**, each operating on a distinct problem and timescale:

| Modulator | What question it answers | When it climbs | What it does |
| :--- | :--- | :--- | :--- |
| **1. Surprise $S(t)$** | *"Is my physics model wrong?"* | Sustained Huber-clipped prediction error between predicted and observed acceleration. | Raises plasticity, adds active probing (D-optimal info gain) to identify $\hat{G}$ and $\hat{B}$, switches/spawns specialist cards. |
| **2. Boredom $B(t)$** | *"Am I stagnating right now?"* | Object isn't making short-term progress over a rolling window (decoupled from static Surprise so jitter can't silence it!). | Adds novelty-escape bonus, penalizes inaction, **inhibits Focus** (prevents molasses stalls), and partners with Surprise to thaw stale cards (**Reconsolidation**). |
| **3. Focus $F(t)$** | *"Am I close to the bullseye and overshooting?"* | Near target (`< 28 cm`, held to `< 34 cm` hysteresis) or crossing/overshooting target pose (`estIoU > 0.42`). | Engages fine force choices, overshoot penalty, **soft-touch landing**, and **closed-loop tactile admittance** — strictly during contact, never slowing orbiting! |
| **4. Frustration $R(t)$** | *"Have I been trapped in a real loop with zero true progress?"* | **Non-relaxing `episodeBestCost` / `episodeBestIoU`** has not improved for `> 15 s` (cannot be fooled by periodic rocking or chasing!). | Triggers **Frustration Reconsolidation** if physics surprise is also high, and at `≥ 80%` fires a **committed walk-around + friction-scaled re-orienting twist (`joltEscape`)**. |

### How this quartet helps performance
Each modulator specifically fixes a failure mode of the others:
- **Boredom** fixes Surprise's zero-error freezes (Demo 02).
- **Decoupled True Boredom** fixes Surprise-Limbo jitter traps (Demo 03).
- **Focus (inhibited by Boredom)** fixes ballistic near-goal ping-pong without turning fine touches into frozen timidity (Demo 07: `-35%` overshoots, `+67%` pure solo goals).
- **Frustration** fixes periodic limit cycles that fool short-window Boredom (Demo 10: `+28%` Full Goals, **`3.6×`** Ch.5 rotating-physics goals).

---

## 6. Soft-Touch Landing & Closed-Loop Tactile Admittance Control
**Code:** [`computeAction`](demos/10_frustration_cycle_breaker/sim.js#L2728)

### How it works in simple language
Because the robot learns the T-block's surface by touch, its map of where the edge sits has ~$\pm 1\text{ cm}$ of error. Against a stiff contact spring ($K = 125\text{ N/m}$), being off by just 1 cm creates a **1.25 N surprise whack** if you push blindly!
When **Focus $F(t)$** is active during contact:
1. **Soft-Touch Landing:** As the bumper nears the surface, approach speed scales smoothly down with remaining distance so it lands softly instead of slapping the block.
2. **Closed-Loop Tactile Admittance:** Once touching, the robot actively reads its own bumper force sensor at 60 Hz. If felt force exceeds its planned gentle target (`chosenStrength + 0.12`), it yields smoothly outward like a compliant human fingertip!

### How it helps performance
Turns noisy, touch-discovered push spots into surgical micro-nudges — cutting overshoots by **32–35%** and cutting pure-solo finish time by **37%** (`37.3 s → 23.6 s`, Demo 07).

---

## 7. Elastic Stigmergic Procedural Skill Bank
**Code:** [`updateSkillSystem`](demos/10_frustration_cycle_breaker/sim.js#L1775), [`depositOrReinforceSkill`](demos/10_frustration_cycle_breaker/sim.js#L1512), [`tryCompileChainedSkill`](demos/10_frustration_cycle_breaker/sim.js#L1488), [`tryCompeteProceduralSkills`](demos/10_frustration_cycle_breaker/sim.js#L2413)

### How it works in simple language
Reactive 2-step planning is great at local nudges, but terrible at multi-step setups (like rotating a T-block 180° before sliding it into the pad). The agent builds its own reusable playbook of **procedural skills** like ants laying pheromone trails ("stigmergy"):
1. **Invariant Relative Key (`computeRelGoal` & `relPoseDist`):** Every skill is indexed by where the target sits *relative to the T-block's own body*. Close to the goal (`< 28 cm`), it matches exact Cartesian `(rx, ry, Δθ)` for precision docking; farther away, it switches to **polar-log `(bearing, logDist, Δθ)`** so a "180° flip + slide" learned at 50 cm also works at 80 cm anywhere on the table!
2. **Motor Syllables & Eligibility Trace:** Continuous pushes are segmented into compact motor syllables and kept in a fading 6-syllable memory trail. When the agent scores a goal, completes a known skill, or makes a big mid-workspace breakthrough, it reinforces the responsible syllables.
3. **Backward Chaining & Compilation (`FRAG → BASIC → CHAINED → COMPILED`):** If push $A$ drops the T-block into the starting zone of a trusted skill $S$, the agent creates a chained skill `[A → call(S)]`. Once confirmed, it **compiles** by absorbing $S$'s steps inline into one fluid 2–4 step maneuver!
4. **Unified $O(N)$ Mental-Rollout Competition:** A skill never blindly hijacks control. Every planning tick, matching skills mentally simulate `Step 0 → Step 1 → Step 2` through the active $SE(2)$ physics card (paying real orbiting distance!) and only take over if the full multi-step sequence genuinely beats the best reactive 2-step move.
5. **Global Geometry + Per-Regime Confidence:** Skills remember *where* to push globally, but track confidence separately per physics card — so skills transfer optimistically to new physics (e.g., Normal T → Heavy Stem) and gracefully lower confidence *only* for a regime where they fail.
6. **Elastic Capacity (`Core Floor 8 ↔ Ceiling 32`):** The bank starts soft-capped at 14, expands up to 32 under a rising metabolic admission bar during dense drill chapters, and shrinks organically back toward its protected 8-skill core as absorbed intermediates decay.

### How it helps performance
- Unlocks genuine non-greedy multi-step setups (180° flips, armpit tucks, sweep-and-dock combos) without expensive deep tree search.
- Cuts late-stage solve times by **24–29%** and boosts pure blank-slate late-window scoring by **+77%** (Demo 08) and **+29%** after switching to Heavy Stem.

---

## 8. Contrastive Sparse-Reward Goal Discovery (`GoalModel`)
**Code:** [`createGoalModel`](demos/10_frustration_cycle_breaker/sim.js#L969), [`updateGoalModel`](demos/10_frustration_cycle_breaker/sim.js#L1006), [`computeAgentInternalCost`](demos/10_frustration_cycle_breaker/sim.js#L1148)

### How it works in simple language
In Demos 09–10, the agent is **not told what the task is** (`computePoseCost` is hidden). The arena simply shows neutral landmarks (a **Green Pad**, a scrambled **Blue Distractor**, and the table center) and emits a single sparse binary `reward = 1` beep whenever the hidden rule holds.
- The agent monitors 6 neutral geometric channels (`T↔Green Pos`, `T↔Green Ang`, `T↔Blue Pos`, `T↔Blue Ang`, `Bot↔Green`, `T↔Center`).
- Whenever `reward = 1` fires, it records the distribution of each channel and compares it against ordinary non-rewarded background states (plus negative evidence when sitting neatly on a cue with *no* reward).
- The channel whose value collapses tightly near zero *only* at reward pulses (`T↔Green Pos`, then `T↔Green Ang` as precision tightens) wins high weight, and the agent **synthesizes its own internal cost function $\hat{J}(s)$** to feed its MPC planner and skill system.
- **Reward Surprise:** If the agent holds the T tightly aligned on its believed pad and receives *no* reward, Reward Surprise spikes and erodes the stale hypothesis — allowing live re-association if the experimenter flips `Green ↔ Blue` mid-run!

### How it helps performance
Removes the last hardcoded task objective: the agent discovers the hidden task in **3.4 seconds (8/8 seeds)** under Chapter 1 shaping, automatically dials its orientation weight to `1.00` as tolerances tighten, and adapts live to flipped reward rules.

---

## 9. 5-Chapter Adaptive Textbook Curriculum (Environmental Shaping)
**Code:** [`CHAPTERS`](demos/10_frustration_cycle_breaker/sim.js#L77), [`spawnCurriculumTrial`](demos/10_frustration_cycle_breaker/sim.js#L366), [`classifyPoseBucket`](demos/10_frustration_cycle_breaker/sim.js#L313)

### How it works in simple language
This mechanism lives **outside the agent** (in the environment, never touching the agent's internal weights). Just like a textbook or human coach structuring practice:
- **Chapter 1 (Goal Association):** Places the T centimeters from the active pad with the robot behind it and scrambles the blue distractor every trial — making accidental first rewards effortless so `GoalModel` locks on in ~3 s.
- **Chapter 2 (Coarse Maneuvers, `48% IoU`):** Cycles straight slides, 90° pivots, 180° flips, and cross-table sweeps so the robot quickly maps all 360° of the T and builds coarse multi-step skills.
- **Chapter 3 (Fine Tightening, `56% → 68% → 78% IoU`):** Gradually tightens the acceptance tolerance, forcing `GoalModel` to discover angle alignment (`AngW → 1.00`) and training Focus/admittance docking.
- **Chapter 4 (Full Mastery + Weakness Drills, `78% IoU`):** Tracks which relative-pose buckets take the robot longest ("deadpoints") and serves targeted drills alongside full random Push-T.
- **Chapter 5 (Dynamics Exam):** Rotates `Normal T`, `Heavy Bar`, `Heavy Stem`, and `Casters + Ice` with wind gusts.

### How it helps performance
Bridges the "zero-reward desert" of sparse-reward manipulation (`0/8 → 8/8` goal discovery) and produces a **cleaner, more compiled skill bank (`3.1` vs `1.1` compiled skills)** that lets a sparse-reward agent outperform an unstructured Oracle-goal agent on an identical Final Exam (`3.75` vs `3.63` goals, `-24%` solve time, Demo 09).

---

## 10. Committed Cycle-Breaker (`joltEscape`) & Settle-Before-Push
**Code:** [`planBehavior`](demos/10_frustration_cycle_breaker/sim.js#L2485), [`computeAction`](demos/10_frustration_cycle_breaker/sim.js#L2728)

### How it works in simple language
When a human gets stuck nudging a T-block back and forth in the exact same awkward corner, they don't keep repeating the same 83 ms nudge — they **back off, walk around to a fresh side, and give it a deliberate re-orienting twist** to change the geometry.
When **Frustration $R(t) \ge 80\%$**:
1. The agent mentally rolls out alternate, under-visited contact spots and picks one that **rotates the T-block without punting it into a wall or throwing it across the table**.
2. It scales the twist force proportionally to its own **learned floor friction (`model.muX / 4.8`)** (firm on sticky surfaces, softer on slippery ones).
3. If the T-block is currently sliding wildly under high physics surprise, it inserts a **`0.55 s` settle pause** first so the robot stops chasing a runaway block.
4. It **commits** to walking around via Dijkstra and executing the full `0.28–0.38 s` twist (fixing the 83 ms snap-back amnesia bug), logging the resulting syllable into `eligTrace` so any successful breakout can become a permanent skill!

### How it helps performance
Breaks long oscillatory traps and physics-switch chasing loops, boosting 400 s Sparse Curriculum Full Goals by **`+28%`** (`6.75 → 8.63`), Ch.5 rotating-physics goals by **`3.6×`** (`0.63 → 2.25`), and cutting >45 s stalls by **`-25%`** (Demo 10).
