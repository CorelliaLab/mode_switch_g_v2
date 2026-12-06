# System Block Diagram — Adaptive Dynamics Agent (Demo 10 Architecture)

Drawn in the control-block-diagram style of [`CorelliaLab/mode_switch_g`](https://corellialab.github.io/mode_switch_g/) (*Figure 0: The design at a glance*). Each box represents one functional role, tagged with the demo that introduced it; each arrow is labeled with the signal it carries. Everything inside the dashed boundary is the **Agent**; everything outside is the **Body, World, and External Shaping** (Curriculum / Coach).

---

## 1. Control Block Diagram (Mermaid)

```mermaid
flowchart TB
    %% Styling classes matching functional roles
    classDef world fill:#f3f4f6,stroke:#4b5563,stroke-width:2px,color:#111827
    classDef goal fill:#ecfdf5,stroke:#059669,stroke-width:2px,color:#064e3b
    classDef mem fill:#eff6ff,stroke:#2563eb,stroke-width:2px,color:#1e3a8a
    classDef mod fill:#fff7ed,stroke:#ea580c,stroke-width:2px,color:#7c2d12
    classDef plan fill:#f5f3ff,stroke:#7c3aed,stroke-width:2px,color:#3b0764
    classDef ctrl fill:#fef2f2,stroke:#dc2626,stroke-width:2px,color:#7f1d1d

    subgraph EXT["Outside the Agent: Environment & Optional Shaping"]
        direction LR
        WORLD["Body & 2D Rigid-Body World\n(T-Block SE(2) physics, 5 regimes,\nwind gusts, walls, pads) [Demo 05-10]"]:::world
        CURR["Adaptive Curriculum / Coach\n(Ch.1-Ch.5 drills, weakness buckets,\nsparse reward pulse r in 0/1) [Demo 06, 09-10]"]:::world
        CURR -->|"trial spawn, regime switch, r(t)"| WORLD
    end

    subgraph AGENT["Agent (Blank-Slate Adaptive Dynamics Loop, 60 Hz)"]
        direction TB

        subgraph PERCEPT_GOAL["1. Task & Goal Discovery"]
            GM["Contrastive GoalModel\n(6 neutral cue channels ->\nself-synthesized J_hat(s) + Reward Surprise) [Demo 09-10]"]:::goal
        end

        subgraph MEMORIES["2. Separated World & Procedural Memories"]
            direction LR
            DYN["Soft-MOSAIC SE(2) Cards\n(Up to 6 RLS slots: B_hat, G_hat, mu_hat;\nsoft blend + Reconsolidation) [Demo 01, 03, 05-10]"]:::mem
            SPAT["Touch Geometry & Affordances\n(19x19 bumpGrid + 8-conn Dijkstra;\nSTM -> LTM push spots) [Demo 06-10]"]:::mem
            SKILL["Elastic Stigmergic Skill Bank\n(Floor 8 <-> Ceiling 32; polar-log keys;\nFRAG -> BASIC -> CHAIN -> COMPILED) [Demo 08-10]"]:::mem
        end

        subgraph MODULATORS["3. Homeostatic Modulator Quartet (Multi-Timescale)"]
            direction LR
            SURP["Surprise S(t)\n(Huber physics residual ->\nplasticity, probing, card switch) [Demo 01-10]"]:::mod
            BORE["True Boredom B(t)\n(Rolling non-progress ->\nnovelty, inhibits Focus, Recon) [Demo 02-03, 07-10]"]:::mod
            FOC["Focus F(t)\n(Near-goal overshoot hysteresis ->\nfine force, soft-touch, admittance) [Demo 07-10]"]:::mod
            FRUST["Frustration R(t)\n(Non-relaxing episodeBest >15s ->\nRecon + committed joltEscape) [Demo 10]"]:::mod
        end

        subgraph DECISION["4. Unified Planning & Mental Simulation (12 Hz)"]
            PLAN["Unified Behavior Planner\n(O(N) Skill Rollout Competition vs.\n2-Step Reactive MPC + Curious Poke\n+ Friction-Scaled joltEscape) [Demo 05-10]"]:::plan
        end

        subgraph EXECUTION["5. Low-Level Sensorimotor Execution (60 Hz)"]
            CTRL["Dijkstra Orbit + Tactile Admittance\n(Obstacle-free approach, Soft-Touch landing,\nclosed-loop bumper force yield, B_hat^-1) [Demo 06-10]"]:::ctrl
        end

        %% Internal Agent Signal Flow
        GM -->|"J_hat(s), estTarget, estIoU"| SPAT
        GM -->|"J_hat(s), estTarget, estIoU"| SKILL
        GM -->|"curCost, estIoU"| BORE
        GM -->|"curCost, estIoU"| FOC
        GM -->|"curCost, estIoU"| FRUST
        GM -->|"J_hat(s)"| PLAN

        DYN -->|"Huber residuals e_eff, e_obj"| SURP
        DYN -->|"blended (B_hat, G_hat, mu_hat), slotId"| PLAN
        DYN -->|"B_hat, precisionBias"| CTRL
        DYN -->|"active slotId (regime conf)"| SKILL

        SPAT -->|"LTM/STM push spots + arcDist"| PLAN
        SPAT -->|"learned bumpGrid + Dijkstra path"| CTRL
        SPAT -->|"affordance match"| SKILL

        SKILL -->|"candidate multi-step macros"| PLAN
        PLAN -->|"active syllable / skill execution"| SKILL

        SURP -->|"plasticity, D-opt info gain, spawn"| DYN
        SURP -->|"active probe weight"| PLAN
        BORE -->|"thaw lock (B and S)"| DYN
        BORE -->|"inhibit F(t) (anti-molasses)"| FOC
        BORE -->|"novelty escape bonus"| PLAN
        FOC -->|"fine strengths + overshoot penalty"| PLAN
        FOC -->|"soft-touch + admittance gain"| CTRL
        FRUST -->|"thaw/spawn (R and S)"| DYN
        FRUST -->|"commit wall-safe joltEscape + settle"| PLAN

        PLAN -->|"target spot, angOff, F_des, mode"| CTRL
    end

    %% Closed-Loop Agent <-> World Interfaces
    WORLD -->|"pose (tx,ty,th), pusher (px,py), v, pads, r(t)"| GM
    WORLD -->|"accel (a_p, a_T, alpha), felt wrench (f_x, f_y, tau)"| DYN
    WORLD -->|"pusher pos (lx,ly), bumper contact (fx,fy)"| SPAT
    WORLD -->|"contact episode events, reward pulse"| SKILL
    WORLD -->|"bumper force (fx,fy), pose, vel"| CTRL
    CTRL -->|"motor command u(t) = (u_x, u_y)"| WORLD
    WORLD -->|"trial solve time, bucket stats"| CURR
```

---

## 2. Plain-Text ASCII Control Block Diagram

*(Identical topology to the Mermaid diagram above, for raw-text reading without a diagram renderer.)*

```text
==========================================================================================
                         OUTSIDE THE AGENT (ENVIRONMENT & SHAPING)
==========================================================================================
  +--------------------------------------+         +------------------------------------+
  |  Adaptive Curriculum / Optional Coach|-------->|    Body & 2D Rigid-Body World      |
  |  Ch.1-Ch.5 drills, weakness buckets, | spawn,  |  T-Block SE(2) physics, 5 regimes, |
  |  sparse binary reward r(t) in {0,1}  | regime  |  wind gusts, arena walls, pads     |
  +--------------------------------------+         +------------------------------------+
         ^                                            |   |   |   |                  ^
         | trial outcome & solve time                 |   |   |   |                  |
         +--------------------------------------------+   |   |   |                  |
                                                          |   |   |                  |
+ - - - - - - - - - - - - - - - - - - - - - - - - - - - - | - | - | - - - - - - - -  | - +
:                AGENT  (Blank-Slate Adaptive Dynamics Loop, 60 Hz)                  |   :
:                                                         |   |   |                  |   :
:  [1. GOAL DISCOVERY]                                    v   |   |                  |   :
:  +----------------------------------------------------+     |   |                  |   :
:  | Contrastive GoalModel [Demo 09-10]                 |<----+   |                  |   :
:  | 6 neutral channels + r(t) -> J_hat(s), estTarget   |  obs,   |                  |   :
:  | + Reward Surprise (live Green <-> Blue re-assoc)   |  pads,  |                  |   :
:  +----------------------------------------------------+  r(t)   |                  |   :
:        | J_hat(s), curCost, estTarget, estIoU                   |                  |   :
:        +------------------+--------------------+                |                  |   :
:                           |                    |                v                  |   :
:  [2. SEPARATED MEMORIES]  |                    |    accel, wrench, contact         |   :
:  +------------------------v--+  +--------------v-------------+  +------------------+   :
:  | Soft-MOSAIC SE(2) Cards   |  | Touch Geometry & Spots     |  | Elastic Skill    |   :
:  | [Demo 01, 03, 05-10]      |  | [Demo 06-10]               |  | Bank [Demo 08-10]|   :
:  | <=6 RLS slots: B, G, mu   |  | 19x19 bumpGrid + Dijkstra  |  | Floor 8 <-> 32   |   :
:  | soft blend, lock & Recon  |  | STM -> LTM push spots      |  | polar-log keys,  |   :
:  +---------------------------+  +----------------------------+  | chain & compile  |   :
:        |  ^          |  ^               |       |               +------------------+   :
:   res  |  | thaw/    |  |               |spots, |grid/path        ^      | macros      :
:   e(t) |  | plastic  |  | (B,G,mu)      |arcDist|                 |syl   |             :
:        v  |          |  |               |       |                 |      v             :
:  [3. HOMEOSTATIC MODULATOR QUARTET]     |       |     [4. UNIFIED PLANNER (12 Hz)]     :
:  +----------------------------------+   |       |     +----------------------------+   :
:  | Surprise S(t)    [Demo 01-10]    |   +------------>| Unified Behavior Planner   |   :
:  |   Huber physics residual -> probe|           |     | [Demo 05-10]               |   :
:  | True Boredom B(t)[Demo 02-03]    |---------------->| - O(N) Skill Rollout Comp. |   :
:  |   rolling stall -> novelty, Recon|           |     | - 2-Step Reactive MPC      |   :
:  | Focus F(t)       [Demo 07-10]    |-----+     |     | - Curious Poke Reflex      |   :
:  |   near-goal overshoot (inhibited |     |     |     | - Friction-Scaled Commit   |   :
:  |   by B) -> fine force/admittance |     |     |     |   joltEscape + settle      |   :
:  | Frustration R(t) [Demo 10]       |-----|---------->+----------------------------+   :
:  |   non-relaxing best>15s -> jolt  |     |     |                   |                  :
:  +----------------------------------+     |     |                   | spot, angOff,    :
:                                           |     |                   | F_des, mode      :
:                                           v     v                   v                  :
:                               [5. SENSORIMOTOR EXECUTION (60 Hz)]                      :
:                               +----------------------------------------------------+   :
:                               | Dijkstra Orbit + Soft-Touch + Tactile Admittance   |   :
:                               | [Demo 06-10]: detour around bumpGrid, slow landing |   :
:                               | near surface, yield if |F_bumper| > F_des, B_hat^-1|   :
:                               +----------------------------------------------------+   :
:                                                                     | u(t)=(u_x,u_y)   :
+ - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - | - - - - - - - - -+
                                                                      +------------------+
```

---

## 3. Role Key

| Color / Subsystem | Role |
| :--- | :--- |
| **Grey (Outside Agent)** | **Body, World & External Shaping:** 2D rigid-body $SE(2)$ simulator, 5 hidden dynamics regimes, wind gusts, neutral landmarks, sparse reward emitter, and optional Curriculum/Coach. |
| **Green (Task & Goal)** | **Contrastive Goal Discovery:** Infers which landmark/feature predicts sparse binary rewards and synthesizes internal cost $\hat{J}(s)$. |
| **Blue (Memories)** | **Separated World & Procedural Memories:** Fast $SE(2)$ physics cards (`Soft-MOSAIC`), spatial touch occupancy (`bumpGrid` + `STM→LTM` spots), and slow procedural skills (`Elastic Bank 8↔32`). |
| **Orange (Modulators)** | **Homeostatic Modulator Quartet:** Continuous internal drives ($S, B, F, R$) balancing plasticity, exploration, precision, memory reconsolidation, and cycle-breaking. |
| **Purple (Planner)** | **Unified Mental-Rollout Planner:** Competes multi-step procedural skills against reactive 2-step MPC through the active physics card, plus curious poking and committed cycle-breaking. |
| **Red (Execution)** | **Closed-Loop Tactile Motor Control:** Dijkstra detouring around touch-mapped geometry, soft-touch landing, 60 Hz bumper-force admittance yielding, and inverse effector mapping $\hat{B}^{-1}$. |

---

## 4. The Diagram in Words

*(Written in the same self-contained narrative style as `mode_switch_g` Figure 0.)*

Inside the dashed agent boundary sit **five tightly coupled subsystems**:

1. **Goal Discovery (`GoalModel`):** Reads neutral scene cues (T-block pose, Green Pad, scrambled Blue Distractor, pusher pose) and sparse binary reward pulses $r(t) \in \{0, 1\}$ from the world. By contrasting cue distributions at reward pulses against non-rewarded states, it discovers which pad and alignment rule matter and synthesizes an internal cost function $\hat{J}(s)$ (plus Reward Surprise to re-associate if the active pad flips).
2. **Separated Memories:** Experience is factorized into three specialized stores that adapt on different timescales and transfer independently:
   - **Soft-MOSAIC $SE(2)$ Dynamics Cards** regress observed body-frame acceleration on felt contact wrench to learn $\hat{B}, \hat{G}, \hat{\mu}$, blending active cards smoothly by prediction accuracy and locking mature cards against gusts.
   - **Touch Geometry & Contact Affordances** paint a `19×19` local obstacle grid (`bumpGrid`) from physical collisions and consolidate helpful push locations from `STM` into `LTM`.
   - **Elastic Stigmergic Skill Bank (`8↔32` slots)** segments contact episodes into motor syllables, indexes them by invariant T-frame pose keys (Cartesian near-goal, polar-log mid/far), backward-chains `[Step → call(S)]`, and compiles confirmed chains inline while storing confidence per physics card.
3. **Homeostatic Modulator Quartet:** Four continuous internal signals steer learning and control: **Surprise $S(t)$** reacts to physics prediction errors (driving plasticity, probing, and card switches); **True Boredom $B(t)$** reacts to short-window physical stagnation (driving novelty escapes, inhibiting Focus against molasses stalls, and thawing stale cards alongside Surprise); **Focus $F(t)$** reacts to near-goal overshoots (recruiting fine force levels, soft-touch landing, and tactile admittance); and **Frustration $R(t)$** tracks a non-relaxing `episodeBestCost` over `> 15 s` to catch periodic limit cycles that fool Boredom, triggering Frustration Reconsolidation or a committed walk-around twist.
4. **Unified Behavior Planner (`12 Hz`):** Rolls out candidate actions through the blended $SE(2)$ card — competing multi-step procedural skills directly against a 2-step reactive MPC yardstick (paying real Dijkstra orbit distances), falling back to a Curious Poke when no push spot helps, or locking into a friction-scaled, wall-safe `joltEscape` when Frustration crosses `80%`.
5. **Sensorimotor Execution (`60 Hz`):** Routes the pusher around the touch-built `bumpGrid` via 8-connected Dijkstra, brakes smoothly on final contact approach (Soft-Touch Landing), yields outward in real time whenever felt bumper force exceeds the planned target (Closed-Loop Tactile Admittance), and maps desired pusher acceleration through $\hat{B}^{-1}$ to output motor command $u(t)$ to the **Body & World**.

Outside the dashed boundary sits the **Body & 2D World** plus an optional **Adaptive Curriculum / Coach** that stages difficulty (Chapters 1–5) and emits only sparse binary rewards without ever writing into the agent's internal memory.

---

## 5. Signal, Data Structure & Timescale Interface Table

| Signal / Store | Representation / Dimensionality | Rate / Timescale | Producer → Consumer(s) | Key Function(s) in Demo 10 `sim.js` |
| :--- | :--- | :--- | :--- | :--- |
| World Observation `obs` | `(tx, ty, th, vx, vy, om, px, py, pvx, pvy, fx, fy, r)` | `60 Hz` (`dt = 1/60 s`) | World → All Agent Blocks | `stepWorld` → `learnAgent`, `computeAction` |
| Internal Cost $\hat{J}(s)$ | Scalar pose cost + `estTarget` + `estIoU` | `60 Hz` (weights adapt over seconds) | `GoalModel` → Modulators, Planner, Skills | `updateGoalModel`, `computeAgentInternalCost` |
| Dynamics Cards (`slots[]`) | Up to 6 slots: $\hat{B}\in\mathbb{R}^{2\times 2}$, $\hat{G}\in\mathbb{R}^{3\times 3}$, $\hat{\mu}\in\mathbb{R}^5$, `P` covs, `maturity` | `60 Hz` RLS; ~2 s to ID regime; persistent archive | `Soft-MOSAIC` → Surprise, Planner, Execution | `predictSlotErrors`, `updateSlot`, `blendModel` |
| Local Occupancy (`bumpGrid`) | `19×19` T-frame grid (`GRID_HALF = 0.66 m`, cell `6.9 cm`) | `60 Hz` touch paint; persistent | Spatial Mem → Execution (Dijkstra), Planner | `updateLearnedBumpGrid`, `planPathOnLearnedGrid` |
| Push Affordances (`affordances[]`) | Dynamic list of `(rx, ry, nx, ny, utility, ltm)` | Contact episodes; STM decay / LTM lock | Spatial Mem → Planner, Skill Bank | `updateAffordances` |
| Procedural Skills (`skills[]`) | Elastic `8↔32` records: `entryRel`, `steps[]`, `callSkillId`, `regimeConf{}` | Episode/breakthrough reinforcement; tens of seconds | Skill Bank ↔ Planner | `updateSkillSystem`, `tryCompeteProceduralSkills` |
| Surprise $S(t)$ | Scalar $\in [0, 1]$ from Huber-clipped `(errEff, errObj)` | Fast (`~0.3–1.5 s` smoothing) | `Soft-MOSAIC` → Plasticity, Planner, Recon | `learnAgent` |
| True Boredom $B(t)$ | Scalar $\in [0, 1]$ from rolling `bestPoseCostWindow` | Medium (`~2–6 s` window) | `GoalModel` → Focus (inhibit), Planner, Recon | `learnAgent` |
| Focus $F(t)$ | Scalar $\in [0, 1]$ with `<28 / <34 cm` hysteresis + overshoot count | Fast-medium (`~0.5–3 s`) | `GoalModel` + `B(t)` → Planner, Admittance | `updateFocusModulator` |
| Frustration $R(t)$ | Scalar $\in [0, 1]$ from non-relaxing `episodeBestCost` (`>15 s` gate) | Slow (`15–30 s` horizon) | `GoalModel` → Reconsolidation, `joltEscape` | `learnAgent`, `planBehavior` |
| Planned Action | `(targetSpot, angOff, F_des, mode, activeSkill / joltEscape)` | `12 Hz` replan (locked during `joltEscape`) | Planner → Execution | `planBehavior` |
| Motor Command `u(t)` | `(u_x, u_y) \in [-16, +16]^2$ via $\hat{B}^{-1}$ | `60 Hz` | Execution → World | `computeAction` |

---

## 6. Ablation & Evolutionary Progression Map

Every major capability in the block diagram maps cleanly to a standalone demo and (from Demo 07 onward) to a **bit-for-bit verified ablation flag** (`diff = 0.00e+0` when disabled):

| Demo / Ablation Arm | Blocks Active | Blocks Removed / Simplified |
| :--- | :--- | :--- |
| **Demo 01 (`Soft-MOSAIC`)** | Dynamics Cards + Surprise + 2D Block MPC | Point-mass 2D block (no $SE(2)$); no Boredom, Focus, Frustration, Touch Grid, Skills, or GoalModel |
| **Demo 02 (`+ Boredom`)** | Demo 01 + Boredom $B(t)$ | Boredom still suppressed by static Surprise; no Reconsolidation |
| **Demo 03 (`+ Reconsolidation`)** | Demo 02 + Decoupled True Boredom + Reconsolidation | Still 2D block pushing |
| **Demo 04 (`Locomotion`)** | Proprioceptive Fingerprint Cards + Surprise + True Boredom + 7-param CPG search | Swaps pushing MPC for non-convex 4-joint PBD crawler gait discovery |
| **Demo 05 (`Push-T SE(2)`)** | $SE(2)$ Mobility Cards + Surprise + True Boredom + Reconsolidation | Hardcoded 12 `CONTACT_PATCHES`, hardcoded orbit, Oracle goal cost |
| **Demo 06 (`Emergent Skills`)** | Demo 05 + `bumpGrid`/Dijkstra + `STM→LTM` spots + Optional Coach | Removes hardcoded patches & orbit; no Focus/Admittance, Procedural Skills, GoalModel, or Frustration |
| **Demo 07 (`enableFocus: true`)** | Demo 06 + Focus $F(t)$ + Soft-Touch + Tactile Admittance | `enableFocus: false` reproduces Demo 06 |
| **Demo 08 (`enableSkills: true`)** | Demo 07 + 14-Slot Stigmergic Procedural Skill Bank | `enableSkills: false` reproduces Demo 07 **bit-for-bit** (`diff = 0.00e+0`) |
| **Demo 09 (`oracleGoal: false`)** | Demo 08 + Sparse-Reward `GoalModel` + 5-Ch Curriculum + Elastic Bank (`8↔32`) | `oracleGoal: true` + `curriculum: false` gives unstructured Oracle-goal control arm |
| **Demo 10 (`enableFrustration: true`)** | Full Block Diagram (+ Frustration $R(t)$ + `joltEscape` + Frust Recon) | `enableFrustration: false` reproduces Demo 09 **bit-for-bit** (`diff = 0.00e+0`) |
