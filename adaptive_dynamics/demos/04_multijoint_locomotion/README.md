# Demo 04 — Multi-Joint 2D Locomotion (Non-Convex Gait Discovery & Recall)

Directly tests Conclusion #2 from [`mode_switch_g`](https://corellialab.github.io/mode_switch_g/):
> *Worlds where relearning from scratch is genuinely slow or non-convex (e.g., high-dimensional multi-joint locomotion where a broken limb requires a whole new gait).*

## What makes this genuinely harder than Demos 01–03
- **No matrix-inversion shortcut & no pre-trained gaits:** A 6-node, 4-joint 2D side-view crawler (torso + front hip/knee + back hip/knee) simulated with real Position-Based Dynamics (PBD/Verlet), gravity, Coulomb ground friction, and angular joint actuators.
- **Non-convex online CPG gait search:** Both robots start from a clumsy uncoordinated wiggle and must discover rhythmic 7-parameter gaits (`[aBack, aFront, phiBackKnee, phiFrontKnee, phiInterLeg, hipBias, freq]`) online through trial-and-error.
- **5 genuinely gait-incompatible body/terrain regimes:**
  1. **Healthy Stride** — all 4 joints normal.
  2. **All Flipped** — all 4 joint actuators reversed (the Healthy gait marches backward).
  3. **Broken Front Leg** — front hip & knee splinted stiff; requires a back-leg hopping/pushing limp.
  4. **Broken Back Leg** — back leg frozen dragging behind + reversed front knee; requires a front-leg pull crawl.
  5. **Heavy + Cross-Flip** — 1.35× gravity, uphill slope, and opposite leg polarity.
- **Paired `(proprioceptive body fingerprint, discovered gait)` memories:** Each card tracks signed directional joint responsiveness (`+1` normal, `0` locked/splinted, `-1` flipped) + posture, guarded against smearing during surprise spikes. **Soft Surprise** triggers a brief 0.35 s body-check wiggle probe and recalls or spawns gait cards; **True Boredom** breaks rocking-in-place local minima and thaws stale gaits.

## Headless Verification (`node verify.js`)

### Per-regime online gait discovery from scratch (22 s, 5 seeds)
- **Healthy:** `-0.07 m/s` → **`+0.42 m/s`**
- **All Flipped:** `-0.07 m/s` → **`+0.33 m/s`**
- **Front Broken:** `+0.19 m/s` → **`+0.33 m/s`**
- **Back Broken:** `+0.25 m/s` → **`+0.68 m/s`**
- **Heavy + Cross:** `-0.06 m/s` → **`+0.31 m/s`**

### Full 10-stage Coach Curriculum (8 seeds)
| Condition | Agent | Learn Distance | Recall Distance | First 5 s / Recall Switch |
| --- | --- | ---: | ---: | ---: |
| No gusts | **Memory Crawler** | **45.5 m** | **32.8 m** | **11.4 m** |
| No gusts | Forgetful Crawler | 33.5 m | 23.7 m | 6.9 m |
| 0.35 s shoves | **Memory Crawler** | **43.0 m** | **30.0 m** | 6.8 m |
| 0.35 s shoves | Forgetful Crawler | 37.7 m | 21.2 m | 11.0 m |
