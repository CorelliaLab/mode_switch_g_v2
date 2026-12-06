# Demo 05: 2D Push-T — Online SE(2) Rigid-Body Dynamics & Soft-Surprise Memory

An interactive 2D Push-T benchmark testing whether an agent can learn **coupled translational + rotational rigid-body dynamics ($SE(2)$)** on the fly, adapt which faces of a non-convex T-block it pushes, consolidate specialist physics cards, recall them on regime revisits, and thaw stale memories via **True Boredom + Reconsolidation**.

## What Is Hardcoded vs. Learned (Honest Boundary)

- **Hardcoded low-level primitive (pure geometry, zero physics assumptions):**
  - 12 perimeter contact patches around the T-block (`bar-top-L/C/R`, `bar-left/right`, `armpit-L/R`, `stem-up-L/R`, `stem-low-L/R`, `stem-tip`).
  - A non-collision orbit controller that routes the circular pusher around the T-block without bumping it until aligned in front of the chosen patch, then pushes along the requested direction/force.
- **Learned online from scratch (identical model class for `Single-Fast` and `Soft-MOSAIC`):**
  - 2×2 effector matrix $\hat{B}$ (motor command → pusher acceleration).
  - Free-motion linear/angular damping + cross-damping ($\hat{\mu}_x, \hat{\mu}_y, \hat{\mu}_\omega, \hat{d}_{x\omega}, \hat{d}_{y\omega}$).
  - **3×3 body-frame contact mobility tensor $\hat{G}$** mapping local contact wrench $[f_x, f_y, \tau_0]^T$ to body-frame acceleration $[a_{0x}, a_{0y}, \alpha]^T$. Row 3 of $\hat{G}$ directly encodes the hidden center-of-friction / weight pivot $(c_x, c_y)$ via $c_y \approx \hat{G}_{31}/\hat{G}_{33}$, $c_x \approx -\hat{G}_{32}/\hat{G}_{33}$.
- **Planned online from learned dynamics:**
  - Contact-patch macro-MPC simulates all 12 patches × 3 push angles × multiple push strengths through $(\hat{G}, \hat{\mu})$, minimizing predicted 3-keypoint + angle pose error, modulated smoothly by D-optimal RLS covariance info gain (when surprised) and decoupled True Boredom escape.

## 5 Regimes

1. **Normal T-Block** — Uniform weight & friction (`pivot = (0, 0)`).
2. **Weighted Crossbar** — Hidden weight/grip on the crossbar (`pivot = (0, +16.5 cm)`).
3. **Weighted Stem** — Hidden weight/grip on the stem tip (`pivot = (0, -26.5 cm)`).
4. **Crooked Casters + Ice** — +56° skewed mobility, low ice friction, and right-wing pivot (`(+14, +8) cm`).
5. **Reversed Controls + Sticky Spin** — Pusher motors inverted & rotated 25° + heavy sluggish spin (`pivot = (-11, +12) cm`).

## Verified Headless Results (`node demos/05_pusht_dynamics/verify.js`)

### 1. Per-Regime Pivot Identification & Strategy Shift (30 s, 5 seeds)
| Regime | Oracle Goals | Single-Fast | Soft-MOSAIC | True Pivot (cm) | Learned Pivot (cm) | Stem Push % (Oracle / SM) |
|---|---:|---:|---:|---:|---:|---:|
| Normal T | 1.80 | 1.60 | 2.00 | `(0, 0)` | `(0, -2)` | 35% / 32% |
| Heavy Bar | 1.40 | 0.80 | 0.80 | `(0, +17)` | `(0, +16)` | 25% / 25% |
| Heavy Stem | 1.40 | 1.20 | 1.40 | `(0, -27)` | `(0, -26)` | 75% / 50% |
| Casters + Ice | 1.20 | 0.80 | 1.20 | `(+14, +8)` | `(+14, +8)` | 32% / 29% |
| Reversed + Heavy | 1.40 | 1.20 | 1.20 | `(-11, +12)` | `(-9, +9)` | 13% / 27% |

### 2. 5-Regime Learn → Recall Curriculum (8 seeds, 24 s learn / 20 s recall each)
- **No Gusts:**
  - `Oracle`: Learn **4.88** | Recall **4.63** | Total **9.50** (Early Recall IoU **32%**)
  - `Single-Fast`: Learn **4.13** | Recall **1.63** | Total **5.75** (Early Recall IoU **19%**)
  - `Soft-MOSAIC`: Learn **5.13** | Recall **3.63** (**2.2× Single-Fast**) | Total **8.75** (**92% of Oracle**) | Early Recall IoU **28%** | **5.3** slots
- **With 0.35 s Random Gusts:**
  - `Oracle`: Learn **3.38** | Recall **2.38** | Total **5.75**
  - `Single-Fast`: Learn **1.63** | Recall **0.88** | Total **2.50**
  - `Soft-MOSAIC`: Learn **2.38** | Recall **2.00** (**2.3× Single-Fast**) | Total **4.38** (**1.75× Single-Fast**) | **5.3** slots

### 3. Stale Locked Memory Reconsolidation (Heavy Bar locked at 96% maturity on real Heavy Stem, `maxSlots = 1`)
- All 3 seeds triggered Reconsolidation (`Recon = 1–2`), thawed the wrong locked slot, and converged from `cy = +17 cm` all the way to **`cy = -26 to -27 cm`** (true `-27 cm`).
