/**
 * Demo 05: 2D Push-T with Online SE(2) Rigid-Body Dynamics & Soft-Surprise Memory
 *
 * Pure simulation + agent architecture (works in both Node.js and Browser).
 *
 * Physics:
 *  - Circular pusher (robot) interacts with a compound 2-box T-block on a 2D tabletop.
 *  - T-block has true SE(2) pose (x, y, theta) and velocity (vx, vy, omega), simulated
 *    around a regime-dependent hidden center-of-friction / pivot c = (cx, cy) in body frame,
 *    with 2x2 linear mobility M_lin (can include caster skew), rotational mobility m_w,
 *    and damping (mu_lin, mu_w).
 *  - Pusher has 2x2 effector matrix B_true (can be rotated/reversed).
 *
 * Learning (identical model class for Single-Fast and Soft-MOSAIC):
 *  - Effector RLS: 2x2 matrix B_hat (4 params) mapping motor u -> pusher accel.
 *  - Free-motion RLS: damping mu_x, mu_y, mu_w + cross-damping d_xw, d_yw (5 params).
 *  - Contact SE(2) Mobility RLS: 3x3 tensor G_hat (9 params) mapping local contact
 *    wrench w = [fx, fy, tau0] -> body-frame acceleration [a0x, a0y, alpha].
 *    Crucially, row 3 of G_hat directly reveals the hidden pivot offset (cx, cy)!
 *
 * Planning (identical for Oracle, Single-Fast, Soft-MOSAIC):
 *  - Contact-patch macro-MPC over 12 geometric perimeter patches x 3 push angles
 *    x 2 push strengths, scored by predicted T-block 3-keypoint distance + angle
 *    error under the agent's learned (G_hat, mu_hat), plus smooth active-probing
 *    (D-optimal RLS covariance info gain) and decoupled True Boredom escape.
 *  - Non-collision orbit-around-T low-level primitive moves cleanly to the chosen patch.
 */

(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.PushTSim = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // ==================== Constants ====================
  const DT = 1 / 60;
  const ARENA_X = 1.65;
  const ARENA_Y = 1.25;
  const R_PUSH = 0.105;

  // Recessed tabletop mat limits for T-block origin so pusher can always orbit cleanly
  const OBJ_LIM_X = ARENA_X - 0.56;
  const OBJ_LIM_Y = ARENA_Y - 0.54;

  // T-block compound geometry in local body frame (origin ~ uniform geometric centroid)
  // Crossbar: width 0.56, height 0.17, y in [+0.035, +0.205]
  // Stem:     width 0.17, height 0.39, y in [-0.355, +0.035]
  const T_BOXES = [
    { name: 'crossbar', cx: 0.0, cy: 0.120, hx: 0.28, hy: 0.085 },
    { name: 'stem',     cx: 0.0, cy: -0.160, hx: 0.085, hy: 0.195 },
  ];
  const R_T_BOUND = 0.375;

  // 3 geometric keypoints for unit-balanced SE(2) pose cost (left wing, right wing, stem tip)
  const T_KEYPOINTS = [
    { x: -0.24, y: 0.120 },
    { x:  0.24, y: 0.120 },
    { x:  0.00, y: -0.30 },
  ];

  // Precomputed raster sample points inside the T-block for fast exact IoU calculation
  const T_IOU_POINTS = [];
  (function buildIoUPoints() {
    // Crossbar grid: 10 x 3 = 30 pts
    for (let ix = 0; ix < 10; ix++) {
      const x = -0.28 + (ix + 0.5) * (0.56 / 10);
      for (let iy = 0; iy < 3; iy++) {
        const y = 0.035 + (iy + 0.5) * (0.17 / 3);
        T_IOU_POINTS.push({ x, y });
      }
    }
    // Stem grid: 3 x 7 = 21 pts (area ratio 21/30 = 0.70 vs real 0.0663/0.0952 = 0.696!)
    for (let ix = 0; ix < 3; ix++) {
      const x = -0.085 + (ix + 0.5) * (0.17 / 3);
      for (let iy = 0; iy < 7; iy++) {
        const y = -0.355 + (iy + 0.5) * (0.39 / 7);
        T_IOU_POINTS.push({ x, y });
      }
    }
  })();

  // 12 geometric perimeter contact patches in T-block local frame
  // (nx, ny) is outward unit normal from T surface
  const CONTACT_PATCHES = [
    { id: 0,  label: 'bar-top-L',   rx: -0.19,  ry:  0.205, nx:  0, ny:  1 },
    { id: 1,  label: 'bar-top-C',   rx:  0.00,  ry:  0.205, nx:  0, ny:  1 },
    { id: 2,  label: 'bar-top-R',   rx:  0.19,  ry:  0.205, nx:  0, ny:  1 },
    { id: 3,  label: 'bar-left',    rx: -0.28,  ry:  0.120, nx: -1, ny:  0 },
    { id: 4,  label: 'bar-right',   rx:  0.28,  ry:  0.120, nx:  1, ny:  0 },
    { id: 5,  label: 'armpit-L',    rx: -0.220, ry:  0.035, nx:  0, ny: -1 },
    { id: 6,  label: 'armpit-R',    rx:  0.220, ry:  0.035, nx:  0, ny: -1 },
    { id: 7,  label: 'stem-up-L',   rx: -0.085, ry: -0.125, nx: -1, ny:  0 },
    { id: 8,  label: 'stem-up-R',   rx:  0.085, ry: -0.125, nx:  1, ny:  0 },
    { id: 9,  label: 'stem-low-L',  rx: -0.085, ry: -0.265, nx: -1, ny:  0 },
    { id: 10, label: 'stem-low-R',  rx:  0.085, ry: -0.265, nx:  1, ny:  0 },
    { id: 11, label: 'stem-tip',    rx:  0.00,  ry: -0.355, nx:  0, ny: -1 },
  ];

  // Pusher physics constants
  const MU_PUSH = 7.5;
  const U_MAX = 16.0;

  // Contact spring constants
  const K_CONTACT = 125.0;
  const C_CONTACT = 7.5;
  const MU_SLIDE = 0.45; // rubber-on-wood tangential contact friction (~24 deg cone)

  // Goal completion criteria
  const GOAL_IOU_THRESH = 0.78;
  const GOAL_HOLD_TIME = 0.22; // hold inside target briefly so we don't just fly through

  // ==================== Math Utilities ====================
  function clamp(v, lo, hi) {
    return v < lo ? lo : v > hi ? hi : v;
  }

  function wrapAngle(a) {
    while (a > Math.PI) a -= 2 * Math.PI;
    while (a < -Math.PI) a += 2 * Math.PI;
    return a;
  }

  function mulberry32(seed) {
    let a = seed >>> 0;
    return function () {
      a |= 0;
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function rot2Mat(deg) {
    const r = (deg * Math.PI) / 180;
    const c = Math.cos(r);
    const s = Math.sin(r);
    return [c, -s, s, c];
  }

  function scaleMat2(m, s) {
    return [m[0] * s, m[1] * s, m[2] * s, m[3] * s];
  }

  function pointInTLocal(lx, ly) {
    // Box 0: crossbar
    if (lx >= -0.28 && lx <= 0.28 && ly >= 0.035 && ly <= 0.205) return true;
    // Box 1: stem
    if (lx >= -0.085 && lx <= 0.085 && ly >= -0.355 && ly <= 0.035) return true;
    return false;
  }

  // Compute approximate exact IoU between T at (x1, y1, th1) and T at (x2, y2, th2)
  function computeTIoU(x1, y1, th1, x2, y2, th2) {
    const c1 = Math.cos(th1), s1 = Math.sin(th1);
    const c2 = Math.cos(th2), s2 = Math.sin(th2);
    const dx0 = x1 - x2, dy0 = y1 - y2;
    let hits = 0;
    const n = T_IOU_POINTS.length;
    for (let i = 0; i < n; i++) {
      const p = T_IOU_POINTS[i];
      // World offset relative to T2 center
      const wx = dx0 + c1 * p.x - s1 * p.y;
      const wy = dy0 + s1 * p.x + c1 * p.y;
      // Rotate into T2 local frame
      const lx2 = c2 * wx + s2 * wy;
      const ly2 = -s2 * wx + c2 * wy;
      if (pointInTLocal(lx2, ly2)) hits++;
    }
    // Both shapes have identical area A => IoU = hits / (2*n - hits)
    return hits / (2 * n - hits);
  }

  // Balanced 3-keypoint + angle pose cost between T and goal
  function computePoseCost(tx, ty, th, gx, gy, gth) {
    const ct = Math.cos(th), st = Math.sin(th);
    const cg = Math.cos(gth), sg = Math.sin(gth);
    let sumSq = 0;
    for (let i = 0; i < 3; i++) {
      const k = T_KEYPOINTS[i];
      const wx = tx + ct * k.x - st * k.y;
      const wy = ty + st * k.x + ct * k.y;
      const gx_i = gx + cg * k.x - sg * k.y;
      const gy_i = gy + sg * k.x + cg * k.y;
      const dx = wx - gx_i;
      const dy = wy - gy_i;
      sumSq += dx * dx + dy * dy;
    }
    const dth = wrapAngle(th - gth);
    // Extra quadratic angle term breaks 180-deg saddle & guards heading during fine alignment
    return sumSq / 3 + 0.085 * dth * dth;
  }

  // Compute exact 3x3 body-frame mobility tensor G from true regime parameters
  function computeTrueG(regime) {
    const M = regime.M_lin; // [m00, m01, m10, m11]
    const mw = regime.m_w;
    const cx = regime.pivot[0];
    const cy = regime.pivot[1];
    // Row 0: a0x = (M00 + cy^2*mw)*fx + (M01 - cx*cy*mw)*fy + (cy*mw)*tau0
    // Row 1: a0y = (M10 - cx*cy*mw)*fx + (M11 + cx^2*mw)*fy + (-cx*mw)*tau0
    // Row 2: alp = (cy*mw)*fx + (-cx*mw)*fy + mw*tau0
    return [
      M[0] + cy * cy * mw, M[1] - cx * cy * mw,  cy * mw,
      M[2] - cx * cy * mw, M[3] + cx * cx * mw, -cx * mw,
      cy * mw,            -cx * mw,              mw,
    ];
  }

  // ==================== Regimes ====================
  const REGIMES = [
    {
      id: 'normal',
      name: 'Normal T-Block',
      shortName: 'Normal T',
      color: '#3b82f6',
      desc: 'Uniform weight & friction — balanced translation and spin around the center.',
      B: [1, 0, 0, 1],
      M_lin: [1.05, 0, 0, 1.05],
      m_w: 20.0,
      pivot: [0.0, 0.0],
      mu_lin: 5.0,
      mu_w: 5.0,
    },
    {
      id: 'heavy_bar',
      name: 'Weighted Crossbar',
      shortName: 'Heavy Bar',
      color: '#f59e0b',
      desc: 'Lead weight & grip pad on top crossbar — pivots around the bar; swing from the stem!',
      B: [1, 0, 0, 1],
      M_lin: [0.78, 0, 0, 0.78],
      m_w: 24.0,
      pivot: [0.0, 0.165],
      mu_lin: 5.2,
      mu_w: 4.4,
    },
    {
      id: 'heavy_stem',
      name: 'Weighted Stem',
      shortName: 'Heavy Stem',
      color: '#10b981',
      desc: 'Lead weight & grip pad at stem tip — pivots around the base; push/hook the crossbar wings!',
      B: [1, 0, 0, 1],
      M_lin: [0.78, 0, 0, 0.78],
      m_w: 24.0,
      pivot: [0.0, -0.265],
      mu_lin: 5.2,
      mu_w: 4.4,
    },
    {
      id: 'caster_ice',
      name: 'Crooked Casters + Ice',
      shortName: 'Casters + Ice',
      color: '#06b6d4',
      desc: 'Skewed +56° wheels, low ice friction, and right-wing weight — slides sideways & spins unexpectedly.',
      B: [1, 0, 0, 1],
      M_lin: scaleMat2(rot2Mat(56), 1.15),
      m_w: 18.0,
      pivot: [0.14, 0.08],
      mu_lin: 2.3,
      mu_w: 2.7,
    },
    {
      id: 'reversed_heavy',
      name: 'Reversed Controls + Sticky Spin',
      shortName: 'Reversed + Heavy',
      color: '#ec4899',
      desc: 'Pusher motors inverted & rotated 25° + heavy off-center T-block with sluggish rotation.',
      B: scaleMat2(rot2Mat(25), -1.0),
      M_lin: [0.85, 0, 0, 0.85],
      m_w: 11.5,
      pivot: [-0.11, 0.12],
      mu_lin: 5.0,
      mu_w: 5.2,
    },
  ];

  // ==================== Collision & Geometry ====================
  // Closest point on a local axis-aligned box to local point (px, py)
  function closestPointBox(px, py, box) {
    const dx = px - box.cx;
    const dy = py - box.cy;
    const cx = clamp(dx, -box.hx, box.hx);
    const cy = clamp(dy, -box.hy, box.hy);
    const qx = box.cx + cx;
    const qy = box.cy + cy;
    const ox = px - qx;
    const oy = py - qy;
    const distSq = ox * ox + oy * oy;
    if (distSq > 1e-12) {
      const dist = Math.sqrt(distSq);
      return { qx, qy, nx: ox / dist, ny: oy / dist, dist, inside: false };
    }
    // Inside box: find nearest face
    const penX = box.hx - Math.abs(dx);
    const penY = box.hy - Math.abs(dy);
    if (penX < penY) {
      const s = dx >= 0 ? 1 : -1;
      return { qx: box.cx + s * box.hx, qy: py, nx: s, ny: 0, dist: -penX, inside: true };
    } else {
      const s = dy >= 0 ? 1 : -1;
      return { qx: px, qy: box.cy + s * box.hy, nx: 0, ny: s, dist: -penY, inside: true };
    }
  }

  // Signed distance from local point (px, py) to the T-block compound shape
  function distanceToTLocal(px, py) {
    const c0 = closestPointBox(px, py, T_BOXES[0]);
    const c1 = closestPointBox(px, py, T_BOXES[1]);
    return c0.dist < c1.dist ? c0 : c1;
  }

  // Check if local segment A -> B comes closer than `margin` to the T-block
  function segmentHitsTLocal(ax, ay, bx, by, margin) {
    const steps = 10;
    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      const x = ax + (bx - ax) * t;
      const y = ay + (by - ay) * t;
      if (distanceToTLocal(x, y).dist < margin) return true;
    }
    return false;
  }

  // ==================== Physics Environment ====================
  function createWorld(seed, regimeIdx) {
    const rng = mulberry32(seed || 42);
    const rIdx = regimeIdx != null ? regimeIdx : 0;
    const world = {
      seed: seed || 42,
      rng,
      time: 0,
      regimeIdx: rIdx,
      regime: REGIMES[rIdx],
      // Pusher state
      px: -0.7, py: -0.5,
      pvx: 0, pvy: 0,
      // T-block state (geometric origin in world frame)
      tx: -0.35, ty: 0.0, theta: 0.5,
      tvx: 0, tvy: 0, omega: 0,
      // Target T pose
      gx: 0.35, gy: 0.05, gtheta: 0.0,
      // Contact info (last step, in T local frame)
      inContact: false,
      contactFx: 0, contactFy: 0, contactTau0: 0,
      contactRx: 0, contactRy: 0,
      // Goal tracking
      iou: 0,
      goalHoldTimer: 0,
      goalsScored: 0,
      goalHistory: [],
      // Gust state
      gustTimer: 0,
      gustFx: 0, gustFy: 0, gustTau: 0,
      gustActive: false,
      gustCount: 0,
      // History trail for UI
      pusherTrail: [],
      tTrail: [],
    };
    resetPoseAndGoal(world, true);
    return world;
  }

  function spawnGoal(world) {
    // Pick a target T pose that requires meaningful translation AND rotation from current T
    let bestGx = 0.25, bestGy = 0.0, bestGth = 0.0;
    for (let tries = 0; tries < 25; tries++) {
      const gx = (world.rng() * 2 - 1) * (OBJ_LIM_X - 0.24);
      const gy = (world.rng() * 2 - 1) * (OBJ_LIM_Y - 0.20);
      const gth = (world.rng() * 2 - 1) * Math.PI;
      const dist = Math.hypot(gx - world.tx, gy - world.ty);
      const dth = Math.abs(wrapAngle(gth - world.theta));
      if (dist > 0.42 && dist < 1.35 && dth > 0.65) {
        bestGx = gx;
        bestGy = gy;
        bestGth = gth;
        break;
      }
      bestGx = gx;
      bestGy = gy;
      bestGth = gth;
    }
    world.gx = bestGx;
    world.gy = bestGy;
    world.gtheta = bestGth;
    world.goalHoldTimer = 0;
  }

  function resetPoseAndGoal(world, freshPusher) {
    world.tx = (world.rng() * 2 - 1) * 0.45;
    world.ty = (world.rng() * 2 - 1) * 0.30;
    world.theta = (world.rng() * 2 - 1) * Math.PI;
    world.tvx = 0;
    world.tvy = 0;
    world.omega = 0;
    if (freshPusher) {
      const ang = world.rng() * Math.PI * 2;
      world.px = clamp(world.tx + Math.cos(ang) * 0.62, -ARENA_X + 0.2, ARENA_X - 0.2);
      world.py = clamp(world.ty + Math.sin(ang) * 0.62, -ARENA_Y + 0.2, ARENA_Y - 0.2);
      world.pvx = 0;
      world.pvy = 0;
    }
    spawnGoal(world);
    world.iou = computeTIoU(world.tx, world.ty, world.theta, world.gx, world.gy, world.gtheta);
    world.pusherTrail = [];
    world.tTrail = [];
  }

  function setRegime(world, regimeIdx) {
    world.regimeIdx = regimeIdx;
    world.regime = REGIMES[regimeIdx];
  }

  function triggerGust(world) {
    const ang = world.rng() * Math.PI * 2;
    const mag = 5.5 + world.rng() * 3.0;
    world.gustFx = Math.cos(ang) * mag;
    world.gustFy = Math.sin(ang) * mag;
    world.gustTau = (world.rng() * 2 - 1) * 14.0;
    world.gustTimer = 0.35;
    world.gustActive = true;
    world.gustCount++;
  }

  function stepWorld(world, uxRaw, uyRaw, dt) {
    dt = dt || DT;
    const reg = world.regime;

    // Clamp motor command
    const uMag = Math.hypot(uxRaw, uyRaw);
    const uScale = uMag > U_MAX ? U_MAX / uMag : 1.0;
    const ux = uxRaw * uScale;
    const uy = uyRaw * uScale;

    // Save pre-step state for clean observation deltas
    const prevPvx = world.pvx, prevPvy = world.pvy;
    const prevTvx = world.tvx, prevTvy = world.tvy, prevOmega = world.omega;
    const prevTheta = world.theta;

    // Gust update
    let gfx = 0, gfy = 0, gtau = 0;
    if (world.gustTimer > 0) {
      world.gustTimer = Math.max(0, world.gustTimer - dt);
      world.gustActive = world.gustTimer > 0;
      gfx = world.gustFx;
      gfy = world.gustFy;
      gtau = world.gustTau;
    } else {
      world.gustActive = false;
    }

    // 1. Pusher free-space acceleration from B_true * u - MU_PUSH * v_p
    const B = reg.B;
    const paxFree = B[0] * ux + B[1] * uy - MU_PUSH * world.pvx;
    const payFree = B[2] * ux + B[3] * uy - MU_PUSH * world.pvy;

    // 2. Compute contact between pusher and both T-block boxes in T local frame
    const ct = Math.cos(world.theta);
    const st = Math.sin(world.theta);
    const dxw = world.px - world.tx;
    const dyw = world.py - world.ty;
    const plx = ct * dxw + st * dyw;
    const ply = -st * dxw + ct * dyw;

    // Pusher & T velocities in T local frame
    const pvLx = ct * world.pvx + st * world.pvy;
    const pvLy = -st * world.pvx + ct * world.pvy;
    const tvLx = ct * world.tvx + st * world.tvy;
    const tvLy = -st * world.tvx + ct * world.tvy;

    let totalFxLoc = 0;
    let totalFyLoc = 0;
    let totalTau0 = 0;
    let totalWeight = 0;
    let avgRx = 0, avgRy = 0;
    let inContact = false;
    let maxPen = 0;
    let pushOutLx = 0, pushOutLy = 0;

    for (let bi = 0; bi < 2; bi++) {
      const c = closestPointBox(plx, ply, T_BOXES[bi]);
      const pen = R_PUSH - c.dist;
      if (pen > 0) {
        inContact = true;
        // Surface velocity of T at contact point (qx, qy) in local frame
        const surfVx = tvLx - world.omega * c.qy;
        const surfVy = tvLy + world.omega * c.qx;
        // Relative velocity of pusher wrt T surface
        const rvx = pvLx - surfVx;
        const rvy = pvLy - surfVy;
        // Approach speed along inward normal (-nx, -ny)
        const vApp = -(rvx * c.nx + rvy * c.ny);
        const fn = Math.max(0, K_CONTACT * pen + C_CONTACT * Math.max(-0.5, vApp));

        // Tangential friction (pusher drags T slightly along face)
        const txDir = -c.ny;
        const tyDir = c.nx;
        const vt = rvx * txDir + rvy * tyDir;
        const ft = clamp(vt * 8.0, -MU_SLIDE * fn, MU_SLIDE * fn);

        // Force ON T in local frame
        const fx = -c.nx * fn + txDir * ft;
        const fy = -c.ny * fn + tyDir * ft;
        const tau0 = c.qx * fy - c.qy * fx;

        totalFxLoc += fx;
        totalFyLoc += fy;
        totalTau0 += tau0;
        avgRx += c.qx * fn;
        avgRy += c.qy * fn;
        totalWeight += fn;

        if (pen > maxPen) {
          maxPen = pen;
          pushOutLx = c.nx * Math.max(0, pen - 0.052);
          pushOutLy = c.ny * Math.max(0, pen - 0.052);
        }
      }
    }

    if (totalWeight > 1e-6) {
      avgRx /= totalWeight;
      avgRy /= totalWeight;
    }

    // Clamp extreme contact impulse for numerical stability
    const fNorm = Math.hypot(totalFxLoc, totalFyLoc);
    if (fNorm > 22.0) {
      const sc = 22.0 / fNorm;
      totalFxLoc *= sc;
      totalFyLoc *= sc;
      totalTau0 *= sc;
    }

    // 3. Apply exact rigid-body dynamics about true pivot c = (cx, cy)
    const cx = reg.pivot[0];
    const cy = reg.pivot[1];
    // Pivot position & velocity in world frame
    const rcxW = ct * cx - st * cy;
    const rcyW = st * cx + ct * cy;
    let xcw = world.tx + rcxW;
    let ycw = world.ty + rcyW;
    let vcwX = world.tvx - world.omega * rcyW;
    let vcwY = world.tvy + world.omega * rcxW;

    // Effective torque about true pivot c
    const tauEff = totalTau0 - cx * totalFyLoc + cy * totalFxLoc;

    // Linear accel of pivot in local frame from M_lin * f_loc
    const M = reg.M_lin;
    const aPivotLocX = M[0] * totalFxLoc + M[1] * totalFyLoc;
    const aPivotLocY = M[2] * totalFxLoc + M[3] * totalFyLoc;

    const aPivotWx = ct * aPivotLocX - st * aPivotLocY - reg.mu_lin * vcwX + gfx;
    const aPivotWy = st * aPivotLocX + ct * aPivotLocY - reg.mu_lin * vcwY + gfy;
    const alpha = reg.m_w * tauEff - reg.mu_w * world.omega + gtau;

    // Integrate pivot + orientation
    vcwX += aPivotWx * dt;
    vcwY += aPivotWy * dt;
    world.omega += alpha * dt;
    world.omega = clamp(world.omega, -8.0, 8.0);

    xcw += vcwX * dt;
    ycw += vcwY * dt;
    world.theta = wrapAngle(world.theta + world.omega * dt);

    // Reconstruct T geometric origin from pivot
    const ct2 = Math.cos(world.theta);
    const st2 = Math.sin(world.theta);
    const rcxW2 = ct2 * cx - st2 * cy;
    const rcyW2 = st2 * cx + ct2 * cy;
    world.tx = xcw - rcxW2;
    world.ty = ycw - rcyW2;
    world.tvx = vcwX + world.omega * rcyW2;
    world.tvy = vcwY - world.omega * rcxW2;

    // Recessed tabletop mat walls for T-block origin (soft elastic stop)
    let hitWall = false;
    if (world.tx < -OBJ_LIM_X) { world.tx = -OBJ_LIM_X; if (world.tvx < 0) world.tvx *= -0.15; hitWall = true; }
    if (world.tx >  OBJ_LIM_X) { world.tx =  OBJ_LIM_X; if (world.tvx > 0) world.tvx *= -0.15; hitWall = true; }
    if (world.ty < -OBJ_LIM_Y) { world.ty = -OBJ_LIM_Y; if (world.tvy < 0) world.tvy *= -0.15; hitWall = true; }
    if (world.ty >  OBJ_LIM_Y) { world.ty =  OBJ_LIM_Y; if (world.tvy > 0) world.tvy *= -0.15; hitWall = true; }

    // 4. Integrate pusher (with mild reaction force + non-tunneling separation)
    const reactWx = -(ct * totalFxLoc - st * totalFyLoc) * 0.28;
    const reactWy = -(st * totalFxLoc + ct * totalFyLoc) * 0.28;
    world.pvx += (paxFree + reactWx) * dt;
    world.pvy += (payFree + reactWy) * dt;
    world.px += world.pvx * dt;
    world.py += world.pvy * dt;

    if (maxPen > 0.052) {
      // Gentle position projection so pusher never sinks deeply into T
      const sepWx = ct * pushOutLx - st * pushOutLy;
      const sepWy = st * pushOutLx + ct * pushOutLy;
      world.px += sepWx * 0.7;
      world.py += sepWy * 0.7;
    }

    // Clamp pusher inside outer arena
    let pusherWall = false;
    const pLimX = ARENA_X - R_PUSH;
    const pLimY = ARENA_Y - R_PUSH;
    if (world.px < -pLimX) { world.px = -pLimX; world.pvx = Math.max(0, world.pvx); pusherWall = true; }
    if (world.px >  pLimX) { world.px =  pLimX; world.pvx = Math.min(0, world.pvx); pusherWall = true; }
    if (world.py < -pLimY) { world.py = -pLimY; world.pvy = Math.max(0, world.pvy); pusherWall = true; }
    if (world.py >  pLimY) { world.py =  pLimY; world.pvy = Math.min(0, world.pvy); pusherWall = true; }

    world.inContact = inContact;
    world.contactFx = totalFxLoc;
    world.contactFy = totalFyLoc;
    world.contactTau0 = totalTau0;
    world.contactRx = avgRx;
    world.contactRy = avgRy;
    world.time += dt;

    // Observed accelerations (for agent learning)
    const obsPax = (world.pvx - prevPvx) / dt;
    const obsPay = (world.pvy - prevPvy) / dt;
    // Observed T accel in pre-step local body frame
    const obsTaWx = (world.tvx - prevTvx) / dt;
    const obsTaWy = (world.tvy - prevTvy) / dt;
    const obsTaLocX = ct * obsTaWx + st * obsTaWy;
    const obsTaLocY = -st * obsTaWx + ct * obsTaWy;
    const obsAlpha = (world.omega - prevOmega) / dt;

    // Update IoU & goal scoring
    world.iou = computeTIoU(world.tx, world.ty, world.theta, world.gx, world.gy, world.gtheta);
    let scored = false;
    if (world.iou >= GOAL_IOU_THRESH) {
      world.goalHoldTimer += dt;
      if (world.goalHoldTimer >= GOAL_HOLD_TIME) {
        world.goalsScored++;
        world.goalHistory.push({ t: world.time, regime: world.regime.id, iou: world.iou });
        scored = true;
        spawnGoal(world);
        world.iou = computeTIoU(world.tx, world.ty, world.theta, world.gx, world.gy, world.gtheta);
      }
    } else {
      world.goalHoldTimer = Math.max(0, world.goalHoldTimer - dt * 2.0);
    }

    // Trail sampling
    if (Math.floor(world.time * 20) !== Math.floor((world.time - dt) * 20)) {
      world.pusherTrail.push([world.px, world.py]);
      world.tTrail.push([world.tx, world.ty]);
      if (world.pusherTrail.length > 50) world.pusherTrail.shift();
      if (world.tTrail.length > 50) world.tTrail.shift();
    }

    return {
      ux, uy,
      prevPvx, prevPvy,
      prevTvLocX: tvLx, prevTvLocY: tvLy, prevOmega, prevTheta,
      obsPax, obsPay,
      obsTaLocX, obsTaLocY, obsAlpha,
      inContact,
      fxLoc: totalFxLoc, fyLoc: totalFyLoc, tau0: totalTau0,
      hitWall, pusherWall, scored,
    };
  }

  // ==================== Linear Algebra Helpers (2x2 and 3x3 RLS) ====================
  function rlsUpdate2(w, P, x0, x1, y, lambda, huberDelta, lrScale) {
    const pred = w[0] * x0 + w[1] * x1;
    const rawErr = y - pred;
    const absErr = Math.abs(rawErr);
    const effErr = absErr > huberDelta ? (rawErr > 0 ? huberDelta : -huberDelta) : rawErr;

    const Px0 = P[0] * x0 + P[1] * x1;
    const Px1 = P[2] * x0 + P[3] * x1;
    const denom = lambda + x0 * Px0 + x1 * Px1;
    const k0 = Px0 / denom;
    const k1 = Px1 / denom;

    w[0] += lrScale * k0 * effErr;
    w[1] += lrScale * k1 * effErr;

    // Update covariance with forgetting factor
    const invL = 1.0 / (1.0 - lrScale * (1.0 - lambda));
    const nP0 = (P[0] - lrScale * k0 * Px0) * invL;
    const nP1 = (P[1] - lrScale * k0 * Px1) * invL;
    const nP2 = (P[2] - lrScale * k1 * Px0) * invL;
    const nP3 = (P[3] - lrScale * k1 * Px1) * invL;
    P[0] = clamp(nP0, 1e-4, 25.0);
    P[1] = clamp(nP1, -15.0, 15.0);
    P[2] = clamp(nP2, -15.0, 15.0);
    P[3] = clamp(nP3, 1e-4, 25.0);
    return rawErr;
  }

  function rlsUpdate3(w, P, x0, x1, x2, y, lambda, huberDelta, lrScale) {
    const pred = w[0] * x0 + w[1] * x1 + w[2] * x2;
    const rawErr = y - pred;
    const absErr = Math.abs(rawErr);
    const effErr = absErr > huberDelta ? (rawErr > 0 ? huberDelta : -huberDelta) : rawErr;

    const Px0 = P[0] * x0 + P[1] * x1 + P[2] * x2;
    const Px1 = P[3] * x0 + P[4] * x1 + P[5] * x2;
    const Px2 = P[6] * x0 + P[7] * x1 + P[8] * x2;
    const denom = lambda + x0 * Px0 + x1 * Px1 + x2 * Px2;
    const k0 = Px0 / denom;
    const k1 = Px1 / denom;
    const k2 = Px2 / denom;

    w[0] += lrScale * k0 * effErr;
    w[1] += lrScale * k1 * effErr;
    w[2] += lrScale * k2 * effErr;

    const invL = 1.0 / (1.0 - lrScale * (1.0 - lambda));
    P[0] = clamp((P[0] - lrScale * k0 * Px0) * invL, 1e-4, 40.0);
    P[1] = clamp((P[1] - lrScale * k0 * Px1) * invL, -20.0, 20.0);
    P[2] = clamp((P[2] - lrScale * k0 * Px2) * invL, -20.0, 20.0);
    P[3] = clamp((P[3] - lrScale * k1 * Px0) * invL, -20.0, 20.0);
    P[4] = clamp((P[4] - lrScale * k1 * Px1) * invL, 1e-4, 40.0);
    P[5] = clamp((P[5] - lrScale * k1 * Px2) * invL, -20.0, 20.0);
    P[6] = clamp((P[6] - lrScale * k2 * Px0) * invL, -20.0, 20.0);
    P[7] = clamp((P[7] - lrScale * k2 * Px1) * invL, -20.0, 20.0);
    P[8] = clamp((P[8] - lrScale * k2 * Px2) * invL, 1e-4, 40.0);
    return rawErr;
  }

  function quadForm3(P, x0, x1, x2) {
    const Px0 = P[0] * x0 + P[1] * x1 + P[2] * x2;
    const Px1 = P[3] * x0 + P[4] * x1 + P[5] * x2;
    const Px2 = P[6] * x0 + P[7] * x1 + P[8] * x2;
    return Math.max(0, x0 * Px0 + x1 * Px1 + x2 * Px2);
  }

  // ==================== Dynamics Slot (SE(2) Specialist Model) ====================
  function createSlot(id, createdAt) {
    return {
      id,
      createdAt: createdAt || 0,
      // Effector B (2 rows of 2)
      Bx: [1.0, 0.0],
      By: [0.0, 1.0],
      PB: [1.5, 0, 0, 1.5],
      // Free-motion damping: a0x = -muX*vx + dxw*w, a0y = -muY*vy + dyw*w, alpha = -muW*w
      muX: 4.8,
      muY: 4.8,
      muW: 4.8,
      dXw: 0.0,
      dYw: 0.0,
      // Contact 3x3 SE(2) mobility tensor G (3 rows of 3: [fx, fy, tau0])
      // Prior: Normal T-block roughly (1.0, 1.0, 18.0)
      Gx: [1.0, 0.0, 0.0],
      Gy: [0.0, 1.0, 0.0],
      Gw: [0.0, 0.0, 18.0],
      PG: [
        2.5, 0, 0,
        0, 2.5, 0,
        0, 0, 18.0,
      ],
      // Experience & consolidation
      effObs: 0,
      contactObs: 0,
      freeObs: 0,
      maturity: 0, // 0..1 consolidation level
      resp: 1.0,
      errSmooth: 0.3,
      effErrSmooth: 0.2,
      contactErrSmooth: 0.3,
      reconsolidationCount: 0,
      label: 'Slot #' + id,
      lastRegimeHint: '',
    };
  }

  function cloneSlot(src, newId, createdAt) {
    const s = createSlot(newId, createdAt);
    s.Bx = src.Bx.slice();
    s.By = src.By.slice();
    s.muX = src.muX; s.muY = src.muY; s.muW = src.muW;
    s.dXw = src.dXw; s.dYw = src.dYw;
    s.Gx = src.Gx.slice();
    s.Gy = src.Gy.slice();
    s.Gw = src.Gw.slice();
    return s;
  }

  function createOracleModel(regime) {
    const G = computeTrueG(regime);
    const cx = regime.pivot[0], cy = regime.pivot[1];
    return {
      Bx: [regime.B[0], regime.B[1]],
      By: [regime.B[2], regime.B[3]],
      muX: regime.mu_lin,
      muY: regime.mu_lin,
      muW: regime.mu_w,
      dXw: (regime.mu_lin - regime.mu_w) * cy,
      dYw: -(regime.mu_lin - regime.mu_w) * cx,
      Gx: [G[0], G[1], G[2]],
      Gy: [G[3], G[4], G[5]],
      Gw: [G[6], G[7], G[8]],
      PG: [0.01, 0, 0, 0, 0.01, 0, 0, 0, 0.01],
    };
  }

  function describeModel(m) {
    // Infer human-readable pivot offset (cx, cy) and skew from learned G & B
    const mw = Math.max(2.0, m.Gw[2]);
    const cyHat = clamp(m.Gw[0] / mw, -0.35, 0.35);
    const cxHat = clamp(-m.Gw[1] / mw, -0.35, 0.35);
    const mLin = Math.hypot(m.Gx[0], m.Gy[0]);
    const skewDeg = Math.round((Math.atan2(m.Gy[0], m.Gx[0]) * 180) / Math.PI);
    const bDet = m.Bx[0] * m.By[1] - m.Bx[1] * m.By[0];
    const bTrace = m.Bx[0] + m.By[1];

    const tags = [];
    if (bTrace < -0.4) tags.push('Rev B');
    else if (Math.abs(m.Bx[1]) > 0.35 || Math.abs(m.By[0]) > 0.35) tags.push('Rot B');

    if (cyHat > 0.08) tags.push('Bar Pivot +' + Math.round(cyHat * 100) + 'cm');
    else if (cyHat < -0.10) tags.push('Stem Pivot ' + Math.round(cyHat * 100) + 'cm');
    else if (Math.abs(cxHat) > 0.07) tags.push('Side Pivot ' + (cxHat > 0 ? '+' : '') + Math.round(cxHat * 100) + 'cm');
    else tags.push('Center Pivot');

    if (Math.abs(skewDeg) > 18 && mLin > 0.25) tags.push('Skew ' + (skewDeg > 0 ? '+' : '') + skewDeg + '°');
    if (m.muX < 3.3) tags.push('Ice');
    else if (mw < 14.5) tags.push('Heavy Spin');

    return {
      cxHat, cyHat, skewDeg, mw,
      summary: tags.join(' · '),
    };
  }

  function slotModelDistance(a, b) {
    let d = 0;
    // B difference
    d += Math.hypot(a.Bx[0] - b.Bx[0], a.Bx[1] - b.Bx[1], a.By[0] - b.By[0], a.By[1] - b.By[1]) * 1.4;
    // G linear block difference
    d += Math.hypot(a.Gx[0] - b.Gx[0], a.Gx[1] - b.Gx[1], a.Gy[0] - b.Gy[0], a.Gy[1] - b.Gy[1]) * 1.2;
    // G rotational/pivot difference (scaled by typical lever ~0.25)
    d += Math.hypot(a.Gw[0] - b.Gw[0], a.Gw[1] - b.Gw[1]) * 0.22;
    d += Math.abs(a.Gw[2] - b.Gw[2]) * 0.06;
    // Damping difference
    d += Math.abs(a.muX - b.muX) * 0.15;
    return d;
  }

  function predictSlotErrors(slot, obs) {
    // 1. Effector error (only when not in contact and not hitting wall)
    let errEff = null;
    if (!obs.inContact && !obs.pusherWall) {
      const pAx = slot.Bx[0] * obs.ux + slot.Bx[1] * obs.uy - MU_PUSH * obs.prevPvx;
      const pAy = slot.By[0] * obs.ux + slot.By[1] * obs.uy - MU_PUSH * obs.prevPvy;
      errEff = Math.hypot(obs.obsPax - pAx, obs.obsPay - pAy);
    }

    // 2. T-block dynamics error (in local body frame)
    let errFree = null;
    let errContact = null;
    if (!obs.hitWall) {
      const freeAx = -slot.muX * obs.prevTvLocX + slot.dXw * obs.prevOmega;
      const freeAy = -slot.muY * obs.prevTvLocY + slot.dYw * obs.prevOmega;
      const freeAl = -slot.muW * obs.prevOmega;

      if (obs.inContact && Math.hypot(obs.fxLoc, obs.fyLoc) > 0.35) {
        const fx = obs.fxLoc, fy = obs.fyLoc, t0 = obs.tau0;
        const pAx = freeAx + slot.Gx[0] * fx + slot.Gx[1] * fy + slot.Gx[2] * t0;
        const pAy = freeAy + slot.Gy[0] * fx + slot.Gy[1] * fy + slot.Gy[2] * t0;
        const pAl = freeAl + slot.Gw[0] * fx + slot.Gw[1] * fy + slot.Gw[2] * t0;
        // Scale angular accel error by ~0.26 m (typical T radius) so units match m/s^2!
        const ex = obs.obsTaLocX - pAx;
        const ey = obs.obsTaLocY - pAy;
        const ew = (obs.obsAlpha - pAl) * 0.26;
        errContact = Math.sqrt(ex * ex + ey * ey + ew * ew);
      } else if (!obs.inContact) {
        const spd = Math.hypot(obs.prevTvLocX, obs.prevTvLocY) + 0.25 * Math.abs(obs.prevOmega);
        if (spd > 0.08) {
          const ex = obs.obsTaLocX - freeAx;
          const ey = obs.obsTaLocY - freeAy;
          const ew = (obs.obsAlpha - freeAl) * 0.26;
          errFree = Math.sqrt(ex * ex + ey * ey + ew * ew);
        }
      }
    }
    return { errEff, errFree, errContact };
  }

  function updateSlot(slot, obs, weight, isSingleFast, reconsolidating) {
    if (weight < 0.02) return;
    // Plasticity drops smoothly with maturity unless Single-Fast or Reconsolidating
    const plasticity = isSingleFast
      ? 1.0
      : reconsolidating
      ? Math.max(0.68, 1.0 - 0.30 * slot.maturity)
      : Math.max(0.015, 1.0 - 0.985 * slot.maturity);

    const lr = weight * plasticity;
    const lambdaEff = isSingleFast ? 0.945 : (0.955 + 0.043 * slot.maturity);
    const lambdaCon = isSingleFast ? 0.935 : (0.945 + 0.053 * slot.maturity);

    // 1. Update Effector B
    if (!obs.inContact && !obs.pusherWall && Math.hypot(obs.ux, obs.uy) > 0.6) {
      const tx = obs.obsPax + MU_PUSH * obs.prevPvx;
      const ty = obs.obsPay + MU_PUSH * obs.prevPvy;
      // Shared covariance PB updated once via Bx, then same gain applied to By
      const PBcopy = slot.PB.slice();
      rlsUpdate2(slot.Bx, slot.PB, obs.ux, obs.uy, tx, lambdaEff, 4.5, lr);
      rlsUpdate2(slot.By, PBcopy, obs.ux, obs.uy, ty, lambdaEff, 4.5, lr);
      slot.Bx[0] = clamp(slot.Bx[0], -2.2, 2.2);
      slot.Bx[1] = clamp(slot.Bx[1], -2.2, 2.2);
      slot.By[0] = clamp(slot.By[0], -2.2, 2.2);
      slot.By[1] = clamp(slot.By[1], -2.2, 2.2);
      slot.effObs += weight;
    }

    if (obs.hitWall) return;

    // 2. Update Free-motion Damping (simple Huber-clipped LMS with ridge prior)
    if (!obs.inContact) {
      const vx = obs.prevTvLocX, vy = obs.prevTvLocY, om = obs.prevOmega;
      const spd = Math.hypot(vx, vy) + 0.25 * Math.abs(om);
      if (spd > 0.10) {
        const freeLr = 0.08 * lr;
        if (Math.abs(vx) > 0.08) {
          const pred = -slot.muX * vx + slot.dXw * om;
          const err = clamp(obs.obsTaLocX - pred, -4.0, 4.0);
          slot.muX = clamp(slot.muX - freeLr * err * vx / (vx * vx + 0.15), 1.4, 8.5);
          slot.dXw = clamp(slot.dXw + 0.35 * freeLr * err * om / (om * om + 0.5) - 0.005 * slot.dXw, -1.5, 1.5);
        }
        if (Math.abs(vy) > 0.08) {
          const pred = -slot.muY * vy + slot.dYw * om;
          const err = clamp(obs.obsTaLocY - pred, -4.0, 4.0);
          slot.muY = clamp(slot.muY - freeLr * err * vy / (vy * vy + 0.15), 1.4, 8.5);
          slot.dYw = clamp(slot.dYw + 0.35 * freeLr * err * om / (om * om + 0.5) - 0.005 * slot.dYw, -1.5, 1.5);
        }
        if (Math.abs(om) > 0.12) {
          const pred = -slot.muW * om;
          const err = clamp(obs.obsAlpha - pred, -8.0, 8.0);
          slot.muW = clamp(slot.muW - freeLr * err * om / (om * om + 0.25), 1.6, 8.5);
        }
        slot.freeObs += weight;
      }
      return;
    }

    // 3. Update 3x3 Contact Mobility Tensor G
    const fx = obs.fxLoc, fy = obs.fyLoc, t0 = obs.tau0;
    const fMag = Math.hypot(fx, fy);
    if (fMag > 0.45) {
      const freeAx = -slot.muX * obs.prevTvLocX + slot.dXw * obs.prevOmega;
      const freeAy = -slot.muY * obs.prevTvLocY + slot.dYw * obs.prevOmega;
      const freeAl = -slot.muW * obs.prevOmega;
      const dAx = obs.obsTaLocX - freeAx;
      const dAy = obs.obsTaLocY - freeAy;
      const dAl = obs.obsAlpha - freeAl;

      const PGx = slot.PG;
      const PGy = slot.PG.slice();
      const PGw = slot.PG.slice();
      // Scale tau0 feature by 3.0 inside RLS? No, keep native units with diagonal prior P[8]=18
      rlsUpdate3(slot.Gx, PGx, fx, fy, t0, dAx, lambdaCon, 6.0, lr);
      rlsUpdate3(slot.Gy, PGy, fx, fy, t0, dAy, lambdaCon, 6.0, lr);
      rlsUpdate3(slot.Gw, PGw, fx, fy, t0, dAl, lambdaCon, 18.0, lr);

      // Gentle physical bounds so noisy gusts never explode G
      for (let i = 0; i < 2; i++) {
        slot.Gx[i] = clamp(slot.Gx[i], -2.8, 2.8);
        slot.Gy[i] = clamp(slot.Gy[i], -2.8, 2.8);
        slot.Gw[i] = clamp(slot.Gw[i], -12.0, 12.0);
      }
      slot.Gx[2] = clamp(slot.Gx[2], -12.0, 12.0);
      slot.Gy[2] = clamp(slot.Gy[2], -12.0, 12.0);
      slot.Gw[2] = clamp(slot.Gw[2], 3.5, 42.0);

      slot.contactObs += weight;
    }
  }

  // ==================== Agent Architecture ====================
  function createAgent(type, opts) {
    opts = opts || {};
    const maxSlots = type === 'single_fast' ? 1 : (opts.maxSlots || 6);
    const agent = {
      type, // 'oracle' | 'single_fast' | 'soft_mosaic'
      maxSlots,
      slots: [createSlot(1, 0)],
      nextSlotId: 2,
      activeSlotIdx: 0,
      // Surprise & Boredom meters (0..1)
      surprise: 0,
      effSurprise: 0,
      contactSurprise: 0,
      boredom: 0,
      reconsolidating: false,
      reconsolidations: 0,
      spawns: 0,
      recalls: 0,
      lastSettledSlotId: 1,
      // Progress tracker for True Boredom (decoupled from static Surprise!)
      bestPoseCostWindow: Infinity,
      progressTimer: 0,
      lastTtx: 0, lastTty: 0, lastTth: 0,
      recentPatchVisits: new Float64Array(CONTACT_PATCHES.length),
      // Planner state (replan every few frames + commit smoothly)
      planCounter: 0,
      chosenPatchIdx: 0,
      chosenAngle: 0,
      chosenStrength: 1.0,
      patchHoldTimer: 0,
      escapeTimer: 0,
      escapePatchIdx: -1,
      lastGoalKey: '',
      // UI telemetry
      modeText: 'Exploring',
      predictedEndPose: null,
      blendedModel: null,
      probePhase: 0,
    };
    agent.blendedModel = blendModel(agent);
    return agent;
  }

  function blendModel(agent) {
    if (agent.slots.length === 1) {
      const s = agent.slots[0];
      return {
        Bx: s.Bx.slice(), By: s.By.slice(),
        muX: s.muX, muY: s.muY, muW: s.muW, dXw: s.dXw, dYw: s.dYw,
        Gx: s.Gx.slice(), Gy: s.Gy.slice(), Gw: s.Gw.slice(),
        PG: s.PG.slice(),
      };
    }
    const out = {
      Bx: [0, 0], By: [0, 0],
      muX: 0, muY: 0, muW: 0, dXw: 0, dYw: 0,
      Gx: [0, 0, 0], Gy: [0, 0, 0], Gw: [0, 0, 0],
      PG: [0, 0, 0, 0, 0, 0, 0, 0, 0],
    };
    let wSum = 0;
    for (let i = 0; i < agent.slots.length; i++) {
      const s = agent.slots[i];
      const w = s.resp;
      wSum += w;
      out.Bx[0] += w * s.Bx[0]; out.Bx[1] += w * s.Bx[1];
      out.By[0] += w * s.By[0]; out.By[1] += w * s.By[1];
      out.muX += w * s.muX; out.muY += w * s.muY; out.muW += w * s.muW;
      out.dXw += w * s.dXw; out.dYw += w * s.dYw;
      for (let k = 0; k < 3; k++) {
        out.Gx[k] += w * s.Gx[k];
        out.Gy[k] += w * s.Gy[k];
        out.Gw[k] += w * s.Gw[k];
      }
      for (let k = 0; k < 9; k++) out.PG[k] += w * s.PG[k];
    }
    if (wSum > 1e-6) {
      const inv = 1 / wSum;
      out.Bx[0] *= inv; out.Bx[1] *= inv;
      out.By[0] *= inv; out.By[1] *= inv;
      out.muX *= inv; out.muY *= inv; out.muW *= inv;
      out.dXw *= inv; out.dYw *= inv;
      for (let k = 0; k < 3; k++) {
        out.Gx[k] *= inv; out.Gy[k] *= inv; out.Gw[k] *= inv;
      }
      for (let k = 0; k < 9; k++) out.PG[k] *= inv;
    }
    return out;
  }

  function learnAgent(agent, world, obs) {
    if (agent.type === 'oracle') {
      agent.blendedModel = createOracleModel(world.regime);
      agent.surprise = 0;
      agent.boredom = 0;
      return;
    }

    const isSingle = agent.type === 'single_fast';
    const slots = agent.slots;

    // 1. Evaluate Huber-clipped prediction errors across all slots & update responsibilities
    let minErr = Infinity;
    let bestIdx = 0;
    const prevActive = agent.activeSlotIdx;

    for (let i = 0; i < slots.length; i++) {
      const s = slots[i];
      const e = predictSlotErrors(s, obs);
      let stepErr = null;
      if (e.errEff != null) {
        const clipped = Math.min(e.errEff, 5.0);
        s.effErrSmooth = 0.86 * s.effErrSmooth + 0.14 * clipped;
        stepErr = clipped * 0.45;
      }
      if (e.errContact != null) {
        const clipped = Math.min(e.errContact, 6.0);
        s.contactErrSmooth = 0.85 * s.contactErrSmooth + 0.15 * clipped;
        stepErr = stepErr != null ? Math.max(stepErr, clipped) : clipped;
      } else if (e.errFree != null) {
        const clipped = Math.min(e.errFree, 3.5);
        s.contactErrSmooth = 0.94 * s.contactErrSmooth + 0.06 * clipped;
        if (stepErr == null) stepErr = clipped * 0.5;
      }

      if (stepErr != null) {
        s.errSmooth = 0.85 * s.errSmooth + 0.15 * stepErr;
      }

      // Combined diagnostic error for softmax responsibility
      const scoreErr = 0.55 * s.effErrSmooth + 1.0 * s.contactErrSmooth;
      if (scoreErr < minErr) {
        minErr = scoreErr;
        bestIdx = i;
      }
    }

    if (slots.length === 1) {
      slots[0].resp = 1.0;
      agent.activeSlotIdx = 0;
    } else {
      // Softmax responsibilities with mild temperature + sticky EMA
      const temp = 0.36;
      let sumExp = 0;
      const exps = new Array(slots.length);
      for (let i = 0; i < slots.length; i++) {
        const s = slots[i];
        const scoreErr = 0.55 * s.effErrSmooth + 1.0 * s.contactErrSmooth;
        const val = Math.exp(-(scoreErr - minErr) / temp);
        exps[i] = val;
        sumExp += val;
      }
      let topIdx = 0, topResp = -1;
      for (let i = 0; i < slots.length; i++) {
        const targetResp = exps[i] / sumExp;
        slots[i].resp = 0.80 * slots[i].resp + 0.20 * targetResp;
        if (slots[i].resp > topResp) {
          topResp = slots[i].resp;
          topIdx = i;
        }
      }
      // Renormalize
      let rSum = 0;
      for (let i = 0; i < slots.length; i++) rSum += slots[i].resp;
      for (let i = 0; i < slots.length; i++) slots[i].resp /= rSum;
      agent.activeSlotIdx = topIdx;

      const settled = slots[topIdx];
      if (settled.resp > 0.65 && settled.id !== agent.lastSettledSlotId) {
        if (settled.maturity > 0.55 && world.time - settled.createdAt > 4.0) {
          agent.recalls++;
        }
        agent.lastSettledSlotId = settled.id;
      }
    }

    // 2. Compute smooth Soft Surprise S(t) in [0, 1] from active/blended error
    const active = slots[agent.activeSlotIdx];
    const effNorm = clamp((active.effErrSmooth - 0.35) / 2.2, 0, 1);
    const conNorm = clamp((active.contactErrSmooth - 0.42) / 2.3, 0, 1);
    agent.effSurprise = 0.88 * agent.effSurprise + 0.12 * effNorm;
    agent.contactSurprise = 0.85 * agent.contactSurprise + 0.15 * conNorm;
    const rawSurp = Math.max(agent.effSurprise, agent.contactSurprise);
    agent.surprise = 0.88 * agent.surprise + 0.12 * rawSurp;

    // 3. Compute True Boredom B(t) — STRICTLY DECOUPLED from static Surprise!
    // Measures real physical progress toward the current target T pose
    const goalKey = world.gx.toFixed(2) + ',' + world.gy.toFixed(2) + ',' + world.gtheta.toFixed(2);
    const curCost = computePoseCost(world.tx, world.ty, world.theta, world.gx, world.gy, world.gtheta);
    if (goalKey !== agent.lastGoalKey) {
      agent.lastGoalKey = goalKey;
      agent.bestPoseCostWindow = curCost;
      agent.progressTimer = 0;
      agent.boredom = Math.max(0, agent.boredom - 0.5);
      agent.recentPatchVisits.fill(0);
    }

    const tMove = Math.hypot(world.tx - agent.lastTtx, world.ty - agent.lastTty)
                + 0.25 * Math.abs(wrapAngle(world.theta - agent.lastTth));
    agent.lastTtx = world.tx;
    agent.lastTty = world.ty;
    agent.lastTth = world.theta;

    // Rolling progress check: relax reference slowly so a single close pass can't permanently pin Boredom at 1.0
    if (curCost > agent.bestPoseCostWindow) {
      agent.bestPoseCostWindow += (curCost - agent.bestPoseCostWindow) * DT * 0.22;
    }

    if (curCost < agent.bestPoseCostWindow - 0.008) {
      // Genuine pose progress! Reset stagnation
      agent.bestPoseCostWindow = curCost;
      agent.progressTimer = 0;
      agent.boredom = Math.max(0, agent.boredom - DT * 0.75);
    } else if (agent.escapeTimer > 0) {
      // Currently executing an escape maneuver — hold boredom steady until escape finishes
      agent.progressTimer = 0;
    } else {
      agent.progressTimer += DT;
      // Rise if stagnating > 2.2s (faster if T barely moves at all)
      if (agent.progressTimer > 2.2) {
        const rate = tMove < 0.0020 ? 0.34 : 0.16;
        agent.boredom = clamp(agent.boredom + DT * rate, 0, 1);
      } else {
        agent.boredom = Math.max(0, agent.boredom - DT * 0.08);
      }
    }

    // Decay recent patch visit penalties
    for (let i = 0; i < agent.recentPatchVisits.length; i++) {
      agent.recentPatchVisits[i] *= 0.992;
    }

    // 4. Memory Reconsolidation (Demo 03 lesson!):
    // If Boredom AND Surprise are elevated (or shelf is full & active locked slot is surprised), thaw it!
    const wasRecon = agent.reconsolidating;
    agent.reconsolidating = false;
    const needRecon = !isSingle && (
      (active.maturity > 0.35 && agent.boredom > 0.42 && agent.surprise > 0.25) ||
      (active.maturity > 0.50 && agent.surprise > 0.50 && slots.length >= agent.maxSlots)
    );
    if (needRecon) {
      agent.reconsolidating = true;
      if (!wasRecon && active.maturity > 0.55) {
        active.reconsolidationCount++;
        agent.reconsolidations++;
      }
      active.maturity = Math.max(0.22, active.maturity - DT * 0.9);
      // Inflate contact covariance moderately so it re-learns G cleanly
      active.PG[0] = Math.max(active.PG[0], 2.2);
      active.PG[4] = Math.max(active.PG[4], 2.2);
      active.PG[8] = Math.max(active.PG[8], 14.0);
      active.dXw *= 0.94;
      active.dYw *= 0.94;
    }

    // 5. Spawn a new specialist memory slot if ALL existing slots are mature & confused
    if (!isSingle && slots.length < agent.maxSlots) {
      let allConfusedAndMature = true;
      let anyImmature = false;
      for (let i = 0; i < slots.length; i++) {
        if (slots[i].maturity < 0.62 || slots[i].contactObs < 50) anyImmature = true;
        const scErr = Math.max(slots[i].effErrSmooth * 0.85, slots[i].contactErrSmooth);
        if (scErr < 1.08) allConfusedAndMature = false;
      }
      if (!anyImmature && allConfusedAndMature && agent.surprise > 0.46) {
        const fresh = createSlot(agent.nextSlotId++, world.time);
        fresh.resp = 0.85;
        fresh.errSmooth = 0.35;
        fresh.effErrSmooth = 0.30;
        fresh.contactErrSmooth = 0.35;
        for (let i = 0; i < slots.length; i++) slots[i].resp *= 0.15;
        slots.push(fresh);
        agent.activeSlotIdx = slots.length - 1;
        agent.lastSettledSlotId = fresh.id;
        agent.spawns++;
      }
    }

    // 6. Update slot dynamics parameters via weighted RLS
    for (let i = 0; i < slots.length; i++) {
      const s = slots[i];
      const w = isSingle ? 1.0 : s.resp;
      const isRec = agent.reconsolidating && i === agent.activeSlotIdx;
      updateSlot(s, obs, w, isSingle, isRec);

      // Consolidate maturity gradually once a slot has seen enough effector + contact evidence
      // AND currently fits observations well (never lock a broken/wrong model!)
      if (!isSingle && !isRec && w > 0.55) {
        const fitGood = s.effErrSmooth < 0.85 && s.contactErrSmooth < 0.95;
        const hasEvidence = s.effObs > 28 && s.contactObs > 32;
        if (fitGood && hasEvidence) {
          s.maturity = Math.min(1.0, s.maturity + DT * 0.24);
        }
      }
    }

    // 7. Deduplicate if two mature slots converged to nearly identical physics
    if (!isSingle && slots.length > 2) {
      for (let i = 0; i < slots.length; i++) {
        if (slots[i].maturity < 0.7) continue;
        for (let j = i + 1; j < slots.length; j++) {
          if (slots[j].maturity < 0.7) continue;
          if (slotModelDistance(slots[i], slots[j]) < 0.42) {
            // Keep older slot i, drop duplicate j
            slots[i].resp = Math.min(1, slots[i].resp + slots[j].resp);
            slots.splice(j, 1);
            if (agent.activeSlotIdx >= slots.length) agent.activeSlotIdx = i;
            break;
          }
        }
      }
    }

    agent.blendedModel = blendModel(agent);
    active.lastRegimeHint = describeModel(active).summary;
  }

  // ==================== Contact-Patch Macro-MPC Planner ====================
  // Simulate a candidate push at patch `p` with local angle offset `angOff` and push force `fMag`
  function simulateMacroPush(world, model, patch, angOff, fMag, horizonSteps) {
    // Inward push direction in T local frame
    const baseAng = Math.atan2(-patch.ny, -patch.nx);
    const pushAng = baseAng + angOff;
    const fx = Math.cos(pushAng) * fMag;
    const fy = Math.sin(pushAng) * fMag;
    const tau0 = patch.rx * fy - patch.ry * fx;

    let tx = world.tx, ty = world.ty, th = world.theta;
    let vxL = Math.cos(th) * world.tvx + Math.sin(th) * world.tvy;
    let vyL = -Math.sin(th) * world.tvx + Math.cos(th) * world.tvy;
    let om = world.omega;

    const subDt = 0.065;
    const Gx = model.Gx, Gy = model.Gy, Gw = model.Gw;
    const cAx = Gx[0] * fx + Gx[1] * fy + Gx[2] * tau0;
    const cAy = Gy[0] * fx + Gy[1] * fy + Gy[2] * tau0;
    const cAl = Gw[0] * fx + Gw[1] * fy + Gw[2] * tau0;

    for (let s = 0; s < horizonSteps; s++) {
      // Apply push for first 70% of rollout, coast for last 30% so icy/slippery regimes settle!
      const activePush = s < Math.ceil(horizonSteps * 0.72) ? 1.0 : 0.0;
      const ax = activePush * cAx - model.muX * vxL + model.dXw * om;
      const ay = activePush * cAy - model.muY * vyL + model.dYw * om;
      const al = activePush * cAl - model.muW * om;

      vxL += ax * subDt;
      vyL += ay * subDt;
      om = clamp(om + al * subDt, -7.0, 7.0);

      const ct = Math.cos(th), st = Math.sin(th);
      const vwx = ct * vxL - st * vyL;
      const vwy = st * vxL + ct * vyL;
      tx += vwx * subDt;
      ty += vwy * subDt;
      th = wrapAngle(th + om * subDt);
    }

    return { tx, ty, th, fx, fy, tau0 };
  }

  function planContactPatch(agent, world) {
    const model = agent.blendedModel;
    const curCost = computePoseCost(world.tx, world.ty, world.theta, world.gx, world.gy, world.gtheta);

    // Transform current pusher position to T local frame to estimate orbit travel cost
    const ct = Math.cos(world.theta), st = Math.sin(world.theta);
    const plx = ct * (world.px - world.tx) + st * (world.py - world.ty);
    const ply = -st * (world.px - world.tx) + ct * (world.py - world.ty);
    const pAng = Math.atan2(ply, plx);

    // Adaptive push force & horizon: strong pushes when far, delicate taps when close!
    const distToGoal = Math.hypot(world.tx - world.gx, world.ty - world.gy);
    const angToGoal = Math.abs(wrapAngle(world.theta - world.gtheta));
    const veryClose = distToGoal < 0.14 && angToGoal < 0.34;
    const closeFine = distToGoal < 0.32 && angToGoal < 0.65;
    const strengths = veryClose ? [0.40, 0.95, 1.9] : closeFine ? [1.0, 2.2, 4.0] : [2.6, 5.5];
    const angles = [-0.28, 0.0, 0.28];
    const horizonSteps = veryClose ? 4 : closeFine ? 5 : 7;

    // Information-gain probing weight scales smoothly with Surprise + Boredom
    const infoWeight = agent.type === 'oracle'
      ? 0.0
      : (0.006 * agent.contactSurprise + 0.010 * agent.boredom);

    // Boredom escape: pick a genuinely different patch and commit once, then reset boredom!
    if (agent.type !== 'oracle' && agent.boredom > 0.68 && agent.escapeTimer <= 0) {
      agent.escapeTimer = 0.95;
      agent.boredom = 0.22;
      agent.bestPoseCostWindow = curCost;
      agent.progressTimer = 0;
      const escStr = closeFine ? 2.2 : 4.5;
      // Pick the least-recently visited patch that doesn't push T straight into wall
      let bestEsc = 0, bestEscScore = -Infinity;
      for (let pi = 0; pi < CONTACT_PATCHES.length; pi++) {
        const p = CONTACT_PATCHES[pi];
        const sim = simulateMacroPush(world, model, p, 0, escStr, 6);
        const wallPen = (Math.abs(sim.tx) > OBJ_LIM_X - 0.08 || Math.abs(sim.ty) > OBJ_LIM_Y - 0.08) ? -2.0 : 0;
        const info = Math.sqrt(quadForm3(model.PG, sim.fx * 0.2, sim.fy * 0.2, sim.tau0 * 0.5));
        const novelty = -agent.recentPatchVisits[pi] * 1.2 + (pi === agent.chosenPatchIdx ? -1.5 : 0);
        const sc = novelty + 0.35 * info + wallPen;
        if (sc > bestEscScore) {
          bestEscScore = sc;
          bestEsc = pi;
        }
      }
      agent.escapePatchIdx = bestEsc;
      agent.chosenPatchIdx = bestEsc;
      agent.chosenAngle = 0;
      agent.chosenStrength = escStr;
      agent.recentPatchVisits[bestEsc] += 1.5;
    }

    if (agent.escapeTimer > 0) {
      const p = CONTACT_PATCHES[agent.escapePatchIdx];
      const sim = simulateMacroPush(world, model, p, 0, agent.chosenStrength, 6);
      agent.predictedEndPose = sim;
      agent.modeText = agent.reconsolidating
        ? 'Reconsolidation: thawing stale physics & testing ' + p.label
        : 'Boredom escape: trying fresh patch (' + p.label + ')';
      return;
    }

    let bestScore = Infinity;
    let bestPatchIdx = agent.chosenPatchIdx;
    let bestAngle = 0;
    let bestStrength = strengths[0];
    let bestSim = null;

    for (let pi = 0; pi < CONTACT_PATCHES.length; pi++) {
      const p = CONTACT_PATCHES[pi];
      // Angular distance around T from current pusher angle to this patch's staging point
      const sx = p.rx + p.nx * (R_PUSH + 0.06);
      const sy = p.ry + p.ny * (R_PUSH + 0.06);
      const sAng = Math.atan2(sy, sx);
      const arcDist = Math.abs(wrapAngle(sAng - pAng));

      // Check if staging point is inside outer arena walls
      const swx = world.tx + ct * sx - st * sy;
      const swy = world.ty + st * sx + ct * sy;
      if (Math.abs(swx) > ARENA_X - R_PUSH - 0.02 || Math.abs(swy) > ARENA_Y - R_PUSH - 0.02) {
        continue;
      }

      for (let ai = 0; ai < angles.length; ai++) {
        const angOff = angles[ai];
        for (let si = 0; si < strengths.length; si++) {
          const fMag = strengths[si];
          const sim = simulateMacroPush(world, model, p, angOff, fMag, horizonSteps);

          const predCost = computePoseCost(sim.tx, sim.ty, sim.th, world.gx, world.gy, world.gtheta);

          // Soft tabletop boundary penalty
          let wallCost = 0;
          const ox = Math.abs(sim.tx) - (OBJ_LIM_X - 0.06);
          const oy = Math.abs(sim.ty) - (OBJ_LIM_Y - 0.06);
          if (ox > 0) wallCost += 1.6 * ox * ox + 0.25 * ox;
          if (oy > 0) wallCost += 1.6 * oy * oy + 0.25 * oy;

          // Small travel cost + persistence hysteresis so pusher commits smoothly
          const travelCost = 0.008 * arcDist;
          const persistBonus = (pi === agent.chosenPatchIdx) ? -0.007 : 0.0;

          // Active probing info gain when uncertain/surprised (D-optimal wrench covariance)
          let infoBonus = 0;
          if (infoWeight > 1e-4) {
            const q = quadForm3(model.PG, sim.fx * 0.2, sim.fy * 0.2, sim.tau0 * 0.5);
            infoBonus = -infoWeight * Math.min(2.5, Math.sqrt(q));
          }

          // Novelty penalty for repeatedly stalled patches when bored
          const repeatPen = agent.boredom > 0.25
            ? 0.025 * agent.boredom * agent.recentPatchVisits[pi]
            : 0;

          const totalScore = predCost + wallCost + travelCost + persistBonus + infoBonus + repeatPen;
          if (totalScore < bestScore) {
            bestScore = totalScore;
            bestPatchIdx = pi;
            bestAngle = angOff;
            bestStrength = fMag;
            bestSim = sim;
          }
        }
      }
    }

    // If best action doesn't beat staying put and we're already inside the target, ease off
    if (world.iou >= GOAL_IOU_THRESH) {
      agent.chosenStrength = 0;
      agent.predictedEndPose = { tx: world.tx, ty: world.ty, th: world.theta };
      agent.modeText = 'Holding T-block inside target (' + Math.round(world.iou * 100) + '% match)';
      return;
    }

    if (bestPatchIdx !== agent.chosenPatchIdx) {
      agent.patchHoldTimer = 0.35;
    }
    agent.chosenPatchIdx = bestPatchIdx;
    agent.chosenAngle = bestAngle;
    agent.chosenStrength = bestStrength;
    agent.predictedEndPose = bestSim;

    // Record visit if pushing this patch
    if (world.inContact) {
      agent.recentPatchVisits[bestPatchIdx] += 0.08;
    }

    // Plain-English live narration
    const pLabel = CONTACT_PATCHES[bestPatchIdx].label;
    if (agent.type === 'oracle') {
      agent.modeText = 'Oracle pushing ' + pLabel + ' (' + Math.round(world.iou * 100) + '% match)';
    } else if (agent.reconsolidating) {
      agent.modeText = 'Reconsolidation: repairing stale memory on ' + pLabel;
    } else if (agent.effSurprise > 0.38) {
      agent.modeText = 'Motor surprise! Probing effector response';
    } else if (agent.contactSurprise > 0.35) {
      agent.modeText = 'Physics surprise! Probing ' + pLabel + ' to learn pivot';
    } else if (curCost < 0.05) {
      agent.modeText = 'Fine alignment on ' + pLabel + ' (' + Math.round(world.iou * 100) + '% match)';
    } else {
      const mDesc = describeModel(model);
      agent.modeText = 'Pushing ' + pLabel + ' using learned ' + mDesc.summary;
    }
  }

  // ==================== Low-Level Non-Collision Orbit + Push Controller ====================
  function computeAction(agent, world) {
    if (agent.type === 'oracle') {
      agent.blendedModel = createOracleModel(world.regime);
    }

    // Replan macro contact patch at 12 Hz (or immediately on goal change / escape)
    if (agent.escapeTimer > 0) agent.escapeTimer = Math.max(0, agent.escapeTimer - DT);
    if (agent.patchHoldTimer > 0) agent.patchHoldTimer = Math.max(0, agent.patchHoldTimer - DT);
    agent.planCounter++;
    if (agent.planCounter % 5 === 1 || agent.predictedEndPose == null) {
      planContactPatch(agent, world);
    }

    const model = agent.blendedModel;
    const patch = CONTACT_PATCHES[agent.chosenPatchIdx];

    // If holding inside target, back off gently and brake
    let axDes = 0, ayDes = 0;
    if (agent.chosenStrength <= 0.01) {
      axDes = -MU_PUSH * world.pvx * 0.4;
      ayDes = -MU_PUSH * world.pvy * 0.4;
    } else {
      // Transform pusher into T local frame
      const ct = Math.cos(world.theta), st = Math.sin(world.theta);
      const plx = ct * (world.px - world.tx) + st * (world.py - world.ty);
      const ply = -st * (world.px - world.tx) + ct * (world.py - world.ty);

      // Staging point just outside chosen patch
      const stageDist = R_PUSH + 0.065;
      const sx = patch.rx + patch.nx * stageDist;
      const sy = patch.ry + patch.ny * stageDist;

      // Push target: exact desired penetration along inward normal + purely tangential bias
      const baseAng = Math.atan2(-patch.ny, -patch.nx);
      const pushAng = baseAng + agent.chosenAngle;
      const pdx = Math.cos(pushAng);
      const pdy = Math.sin(pushAng);
      const tangX = -patch.ny, tangY = patch.nx;
      const tangComp = pdx * tangX + pdy * tangY;
      const penTarget = clamp(agent.chosenStrength / K_CONTACT, 0.005, 0.052);
      const pxTarg = patch.rx + patch.nx * (R_PUSH - penTarget) + tangX * tangComp * 0.03;
      const pyTarg = patch.ry + patch.ny * (R_PUSH - penTarget) + tangY * tangComp * 0.03;

      // Signed distance along patch outward normal and lateral offset along face
      const dNorm = (plx - patch.rx) * patch.nx + (ply - patch.ry) * patch.ny;
      const dTang = Math.abs((plx - patch.rx) * tangX + (ply - patch.ry) * tangY);
      const readyToPush = dNorm > R_PUSH - 0.065 && dNorm < R_PUSH + 0.14 && dTang < 0.125;

      const distToStage = Math.hypot(plx - sx, ply - sy);
      const blocked = !readyToPush && distToStage > 0.12 && segmentHitsTLocal(plx, ply, sx, sy, R_PUSH + 0.015);
      const nearWrongFace = !readyToPush && distanceToTLocal(plx, ply).dist < R_PUSH + 0.03;

      let goalLocX, goalLocY, maxSpd;
      if (readyToPush) {
        // Ready in front of chosen patch — drive smoothly into the T along push direction!
        goalLocX = pxTarg;
        goalLocY = pyTarg;
        maxSpd = clamp(0.18 + 0.16 * agent.chosenStrength, 0.18, 1.35);
      } else if (blocked || nearWrongFace) {
        // Orbit safely around T-block without bumping it!
        const curRad = Math.hypot(plx, ply);
        const curAng = Math.atan2(ply, plx);
        const targAng = Math.atan2(sy, sx);
        let dAng = wrapAngle(targAng - curAng);

        const orbitR = R_T_BOUND + R_PUSH + 0.065; // ~0.545 m
        const testAng = curAng + Math.sign(dAng || 1) * 0.55;
        const twx = world.tx + ct * (Math.cos(testAng) * orbitR) - st * (Math.sin(testAng) * orbitR);
        const twy = world.ty + st * (Math.cos(testAng) * orbitR) + ct * (Math.sin(testAng) * orbitR);
        if (Math.abs(twx) > ARENA_X - R_PUSH - 0.03 || Math.abs(twy) > ARENA_Y - R_PUSH - 0.03) {
          dAng = dAng > 0 ? dAng - 2 * Math.PI : dAng + 2 * Math.PI;
        }

        const stepAng = nearWrongFace && curRad < orbitR - 0.04
          ? curAng + clamp(dAng, -0.25, 0.25)
          : curAng + clamp(dAng, -0.65, 0.65);
        const targetR = Math.max(orbitR, Math.min(curRad, orbitR + 0.06));
        goalLocX = Math.cos(stepAng) * targetR;
        goalLocY = Math.sin(stepAng) * targetR;
        maxSpd = 1.75;
      } else {
        // Clear line of sight to staging point
        goalLocX = sx;
        goalLocY = sy;
        maxSpd = 1.55;
      }

      // Convert desired local target to world position + feedforward T velocity
      const gwx = world.tx + ct * goalLocX - st * goalLocY;
      const gwy = world.ty + st * goalLocX + ct * goalLocY;
      const surfVwx = world.tvx - world.omega * (st * goalLocX + ct * goalLocY);
      const surfVwy = world.tvy + world.omega * (ct * goalLocX - st * goalLocY);

      const ex = gwx - world.px;
      const ey = gwy - world.py;
      const ed = Math.hypot(ex, ey);
      const gain = readyToPush ? 12.0 : 8.0;
      const desSpd = Math.min(maxSpd, ed * gain);
      const vDesX = (ed > 1e-4 ? (ex / ed) * desSpd : 0) + (readyToPush ? surfVwx * 0.92 : 0);
      const vDesY = (ed > 1e-4 ? (ey / ed) * desSpd : 0) + (readyToPush ? surfVwy * 0.92 : 0);

      // Desired net pusher acceleration in world frame -> desired B*u = a_net + MU_PUSH * v
      const aNetX = (vDesX - world.pvx) * 10.5;
      const aNetY = (vDesY - world.pvy) * 10.5;
      axDes = aNetX + MU_PUSH * world.pvx;
      ayDes = aNetY + MU_PUSH * world.pvy;
    }

    // Invert learned effector matrix B_hat with Tikhonov damping so singular B never blows up
    const b00 = model.Bx[0], b01 = model.Bx[1];
    const b10 = model.By[0], b11 = model.By[1];
    // (B^T B + reg I)^-1 B^T * aDes
    const reg = 0.08;
    const h00 = b00 * b00 + b10 * b10 + reg;
    const h01 = b00 * b01 + b10 * b11;
    const h11 = b01 * b01 + b11 * b11 + reg;
    const det = h00 * h11 - h01 * h01;
    const r0 = b00 * axDes + b10 * ayDes;
    const r1 = b01 * axDes + b11 * ayDes;
    let ux = (h11 * r0 - h01 * r1) / det;
    let uy = (-h01 * r0 + h00 * r1) / det;

    // Targeted effector wiggle probe ONLY when effector surprise itself is elevated (Demo 03 lesson!)
    if (agent.type !== 'oracle' && agent.effSurprise > 0.30 && !world.inContact) {
      agent.probePhase += 0.45;
      const amp = 4.2 * agent.effSurprise;
      ux += Math.cos(agent.probePhase) * amp;
      uy += Math.sin(agent.probePhase * 1.47) * amp;
    }

    // Clamp motor command
    const uMag = Math.hypot(ux, uy);
    if (uMag > U_MAX) {
      ux = (ux / uMag) * U_MAX;
      uy = (uy / uMag) * U_MAX;
    }

    return { ux, uy };
  }

  function stepEpisode(world, agent, dt) {
    const act = computeAction(agent, world);
    const obs = stepWorld(world, act.ux, act.uy, dt || DT);
    learnAgent(agent, world, obs);
    return obs;
  }

  return {
    DT,
    ARENA_X,
    ARENA_Y,
    OBJ_LIM_X,
    OBJ_LIM_Y,
    R_PUSH,
    R_T_BOUND,
    T_BOXES,
    T_KEYPOINTS,
    CONTACT_PATCHES,
    GOAL_IOU_THRESH,
    REGIMES,
    clamp,
    wrapAngle,
    computeTIoU,
    computePoseCost,
    computeTrueG,
    createOracleModel,
    describeModel,
    createWorld,
    resetPoseAndGoal,
    spawnGoal,
    setRegime,
    triggerGust,
    stepWorld,
    createAgent,
    computeAction,
    learnAgent,
    stepEpisode,
  };
});
