# Demo 06: 2D Push-T — Emergent Skill Acquisition (Zero Hardcoded Patches, Zero Hardcoded Orbit)

Removes the two biggest remaining hardcoded behavioral crutches from Demo 05:
1. **No hardcoded `CONTACT_PATCHES`:** The robot starts with **0 known push spots** and discovers contact affordances purely from felt bumper contact + observed object motion (`STM → LTM` consolidation with decay for unhelpful bumps and permanent locking for goal-helping skills).
2. **No hardcoded `orbitR`, `segmentHitsTLocal`, or `T_BOXES` access:** The robot starts with an **empty 19×19 local occupancy grid** (`bumpGrid`). Early on, it literally bumps straight into the T-block; every bump paints the solid boundary into its own mental map, and an 8-connected Dijkstra planner on that learned map naturally invents obstacle-free detours around the T.
3. **Optional Toggleable Coach (`ON → OFF`):** An external Coach can physically guide the robot's hand during early learning without injecting anything into the agent's internal memory. When switched OFF, the robot retains its learned obstacle map, LTM contact skills, and $SE(2)$ dynamics cards and runs completely solo — even transferring those skills across physics regime changes!

## What Is Still Given (Honest Boundary)
- Overhead pose tracking of `(tx, ty, theta)` and target pose `(gx, gy, gtheta)` + bumper force sensor.
- The task goal metric (`computePoseCost` + 78% IoU) and a basic curious-poke reflex ("if I know no way to move this object toward the target, poke around its location from an unexplored angle").
- The $SE(2)$ RLS dynamics learner + Soft-MOSAIC specialist memory shelf from Demo 05.

## Verified Headless Results (`node demos/06_pusht_emergent_skills/verify.js`, 6 seeds)

Timeline: `0–60 s` on **Normal T**, switched live at `t = 60 s` to **Heavy Stem** (`pivot y = -27 cm`) without resetting skills or obstacle maps.

### 1. Pure Blank-Slate Self-Discovery (Coach NEVER used)
| Window | Goals (cum) | Discovered Spots (LTM) | Mapped Solid Cells | Learned `cy` |
|---|---:|---:|---:|---:|
| `0–15 s` | 0.00 (0.00) | 6.0 (3.7 LTM) | 39.5 | 0 cm |
| `15–30 s` | 0.33 (0.33) | 8.2 (5.0 LTM) | 47.8 | 0 cm |
| `30–60 s` | 0.17 (0.50) | 10.3 (7.8 LTM) | 56.8 | 0 cm |
| `60–90 s` (**Heavy Stem**) | 0.33 (**0.83**) | 9.8 (8.5 LTM) | 59.2 | **-22 cm** |

### 2. Coached Bootstrap (Coach ON `0–15 s`, then COMPLETELY OFF `15–90 s`)
| Window | Goals (cum) | Discovered Spots (LTM) | Mapped Solid Cells | Learned `cy` |
|---|---:|---:|---:|---:|
| `0–15 s` (Coach ON) | 0.17 (0.17) | 10.3 (5.8 LTM) | 52.3 | 0 cm |
| `15–30 s` (**Coach OFF**) | 0.50 (0.67) | 11.3 (7.8 LTM) | 56.5 | -1 cm |
| `30–60 s` (**Coach OFF**) | **1.50** (2.17) | 10.2 (8.7 LTM) | 60.2 | 0 cm |
| `60–90 s` (**Heavy Stem, Coach OFF**) | 0.33 (**2.50**) | 10.3 (9.2 LTM) | 63.2 | **-22 cm** |
