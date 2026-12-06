/**
 * Demo 08: Emergent Push-T + Stigmergic Procedural Skill Accumulation, Chaining & Compilation
 *
 * Built directly on top of Demo 07 (bit-for-bit identical when enableSkills = false):
 *  - Zero hardcoded contact patches, zero hardcoded orbit, learned 19x19 obstacle grid
 *  - STM -> LTM contact affordances, Soft-MOSAIC SE(2) dynamics cards
 *  - Triad of continuous modulators: Surprise, Boredom, Focus (with closed-loop tactile admittance)
 *  - Toggleable external Coach (ON -> OFF)
 *
 * New fourth capability: BASAL STIGMERGIC SKILL MEMORY (Fixed Register Bank)
 *  1. Relative State Key: Goal pose in the T-block's own body frame (rx, ry, dtheta) —
 *     completely translation- and rotation-invariant across the arena.
 *  2. Self-Discovered Motor Syllables: Segments the continuous action stream into natural
 *     contact episodes grounded in the agent's own learned affordances (global body-frame
 *     contact geometry + effort band + angle offset).
 *  3. Soft-Edge Sliding Eligibility Window + Predictive Progress Triggers:
 *     Accumulates recurring patterns on (a) goal solves, (b) entering & completing an existing
 *     trusted skill (backward chaining!), and (c) major breakthrough cost drops.
 *  4. Fixed-Register Hierarchy (Fragment -> Basic -> Chained [Step -> call(S)] -> Compiled):
 *     - Intermediate chained skills call trusted basic skills.
 *     - Once reliable, chained skills COMPILE (absorb/flatten sub-skill steps inline) and no
 *       longer depend on the sub-skill.
 *     - Eviction protects high-standalone-utility basics (like endgame fine docks) while
 *       reclaiming absorbed intermediates and time-decayed stale skills.
 *  5. Global Skill Geometry + Regime-Tagged Confidence:
 *     Skills optimistically transfer to new dynamics regimes (e.g., stair gait on a hill),
 *     adapt/decay confidence ONLY for that regime on surprise-abort, and keep original-regime
 *     confidence intact.
 */

(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.PushTSkillSim = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // ==================== World Constants ====================
  const DT = 1 / 60;
  const ARENA_X = 1.65;
  const ARENA_Y = 1.25;
  const R_PUSH = 0.105;
  const OBJ_LIM_X = ARENA_X - 0.56;
  const OBJ_LIM_Y = ARENA_Y - 0.54;

  // Physics-engine-only T-block geometry (NEVER read by the agent!)
  const T_BOXES = [
    { name: 'crossbar', cx: 0.0, cy: 0.120, hx: 0.28, hy: 0.085 },
    { name: 'stem',     cx: 0.0, cy: -0.160, hx: 0.085, hy: 0.195 },
  ];

  const T_KEYPOINTS = [
    { x: -0.24, y: 0.120 },
    { x:  0.24, y: 0.120 },
    { x:  0.00, y: -0.30 },
  ];

  const T_IOU_POINTS = [];
  (function buildIoUPoints() {
    for (let ix = 0; ix < 10; ix++) {
      const x = -0.28 + (ix + 0.5) * (0.56 / 10);
      for (let iy = 0; iy < 3; iy++) T_IOU_POINTS.push({ x, y: 0.035 + (iy + 0.5) * (0.17 / 3) });
    }
    for (let ix = 0; ix < 3; ix++) {
      const x = -0.085 + (ix + 0.5) * (0.17 / 3);
      for (let iy = 0; iy < 7; iy++) T_IOU_POINTS.push({ x, y: -0.355 + (iy + 0.5) * (0.39 / 7) });
    }
  })();

  // External Coach's reference spots (ONLY used when Coach is ON)
  const COACH_SPOTS = [
    { rx: -0.19,  ry:  0.205, nx:  0, ny:  1 },
    { rx:  0.00,  ry:  0.205, nx:  0, ny:  1 },
    { rx:  0.19,  ry:  0.205, nx:  0, ny:  1 },
    { rx: -0.28,  ry:  0.120, nx: -1, ny:  0 },
    { rx:  0.28,  ry:  0.120, nx:  1, ny:  0 },
    { rx: -0.220, ry:  0.035, nx:  0, ny: -1 },
    { rx:  0.220, ry:  0.035, nx:  0, ny: -1 },
    { rx: -0.085, ry: -0.125, nx: -1, ny:  0 },
    { rx:  0.085, ry: -0.125, nx:  1, ny:  0 },
    { rx: -0.085, ry: -0.265, nx: -1, ny:  0 },
    { rx:  0.085, ry: -0.265, nx:  1, ny:  0 },
    { rx:  0.00,  ry: -0.355, nx:  0, ny: -1 },
  ];

  const GRID_N = 19;
  const GRID_HALF = 0.66;
  const GRID_CELL = (2 * GRID_HALF) / GRID_N;

  const MU_PUSH = 7.5;
  const U_MAX = 16.0;
  const K_CONTACT = 125.0;
  const C_CONTACT = 7.5;
  const MU_SLIDE = 0.45;
  const GOAL_IOU_THRESH = 0.78;
  const GOAL_HOLD_TIME = 0.22;

  // ==================== Math Utilities ====================
  function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }

  function wrapAngle(a) {
    while (a > Math.PI) a -= 2 * Math.PI;
    while (a < -Math.PI) a += 2 * Math.PI;
    return a;
  }

  function mulberry32(seed) {
    let a = seed >>> 0;
    return function () {
      a |= 0; a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function rot2Mat(deg) {
    const r = (deg * Math.PI) / 180;
    const c = Math.cos(r), s = Math.sin(r);
    return [c, -s, s, c];
  }

  function scaleMat2(m, s) { return [m[0] * s, m[1] * s, m[2] * s, m[3] * s]; }

  function pointInTLocal(lx, ly) {
    if (lx >= -0.28 && lx <= 0.28 && ly >= 0.035 && ly <= 0.205) return true;
    if (lx >= -0.085 && lx <= 0.085 && ly >= -0.355 && ly <= 0.035) return true;
    return false;
  }

  function computeTIoU(x1, y1, th1, x2, y2, th2) {
    const c1 = Math.cos(th1), s1 = Math.sin(th1);
    const c2 = Math.cos(th2), s2 = Math.sin(th2);
    const dx0 = x1 - x2, dy0 = y1 - y2;
    let hits = 0;
    const n = T_IOU_POINTS.length;
    for (let i = 0; i < n; i++) {
      const p = T_IOU_POINTS[i];
      const wx = dx0 + c1 * p.x - s1 * p.y;
      const wy = dy0 + s1 * p.x + c1 * p.y;
      if (pointInTLocal(c2 * wx + s2 * wy, -s2 * wx + c2 * wy)) hits++;
    }
    return hits / (2 * n - hits);
  }

  function computePoseCost(tx, ty, th, gx, gy, gth) {
    const ct = Math.cos(th), st = Math.sin(th);
    const cg = Math.cos(gth), sg = Math.sin(gth);
    let sumSq = 0;
    for (let i = 0; i < 3; i++) {
      const k = T_KEYPOINTS[i];
      const dx = (tx + ct * k.x - st * k.y) - (gx + cg * k.x - sg * k.y);
      const dy = (ty + st * k.x + ct * k.y) - (gy + sg * k.x + cg * k.y);
      sumSq += dx * dx + dy * dy;
    }
    const dth = wrapAngle(th - gth);
    return sumSq / 3 + 0.085 * dth * dth;
  }

  // Translation- & rotation-invariant goal pose expressed in the T-block's own body frame
  function computeRelGoal(tx, ty, th, gx, gy, gth) {
    const ct = Math.cos(th), st = Math.sin(th);
    const dxW = gx - tx, dyW = gy - ty;
    return {
      rx: ct * dxW + st * dyW,
      ry: -st * dxW + ct * dyW,
      dth: wrapAngle(gth - th),
    };
  }

  function relPoseDist(a, b) {
    const da = Math.hypot(a.rx, a.ry);
    const db = Math.hypot(b.rx, b.ry);
    // Near goal (< 28 cm): exact Cartesian + orientation precision for fine docking skills
    if (da < 0.28 && db < 0.28) {
      const drx = a.rx - b.rx;
      const dry = a.ry - b.ry;
      const dth = wrapAngle(a.dth - b.dth) * 0.36;
      return Math.sqrt(drx * drx + dry * dry + dth * dth);
    }
    // Mid/Far workspace: direction bearing + log-distance + relative rotation!
    // Allows a "Sweep & Rotate" learned at 70cm to generalize cleanly to 110cm in the same direction.
    const dLog = Math.abs(Math.log(1 + da / 0.28) - Math.log(1 + db / 0.28)) * 0.42;
    const bearA = Math.atan2(a.ry, a.rx);
    const bearB = Math.atan2(b.ry, b.rx);
    const dBear = Math.abs(wrapAngle(bearA - bearB)) * 0.36;
    const dAng = Math.abs(wrapAngle(a.dth - b.dth)) * 0.32;
    return Math.sqrt(dLog * dLog + dBear * dBear + dAng * dAng);
  }

  function computeTrueG(regime) {
    const M = regime.M_lin, mw = regime.m_w, cx = regime.pivot[0], cy = regime.pivot[1];
    return [
      M[0] + cy * cy * mw, M[1] - cx * cy * mw,  cy * mw,
      M[2] - cx * cy * mw, M[3] + cx * cx * mw, -cx * mw,
      cy * mw,            -cx * mw,              mw,
    ];
  }

  // ==================== Regimes ====================
  const REGIMES = [
    {
      id: 'normal', name: 'Normal T-Block', shortName: 'Normal T', color: '#3b82f6',
      desc: 'Uniform weight & friction — balanced translation and spin.',
      B: [1, 0, 0, 1], M_lin: [1.05, 0, 0, 1.05], m_w: 20.0, pivot: [0.0, 0.0], mu_lin: 5.0, mu_w: 5.0,
    },
    {
      id: 'heavy_bar', name: 'Weighted Crossbar', shortName: 'Heavy Bar', color: '#f59e0b',
      desc: 'Heavy grip pad on crossbar — pivots around the top bar.',
      B: [1, 0, 0, 1], M_lin: [0.78, 0, 0, 0.78], m_w: 24.0, pivot: [0.0, 0.165], mu_lin: 5.2, mu_w: 4.4,
    },
    {
      id: 'heavy_stem', name: 'Weighted Stem', shortName: 'Heavy Stem', color: '#10b981',
      desc: 'Heavy grip pad on stem tip — pivots around the stem base.',
      B: [1, 0, 0, 1], M_lin: [0.78, 0, 0, 0.78], m_w: 24.0, pivot: [0.0, -0.265], mu_lin: 5.2, mu_w: 4.4,
    },
    {
      id: 'caster_ice', name: 'Crooked Casters + Ice', shortName: 'Casters + Ice', color: '#06b6d4',
      desc: 'Skewed +56° casters, low ice friction, and right-wing weight — tests skill transfer & adaptation.',
      B: [1, 0, 0, 1], M_lin: scaleMat2(rot2Mat(56), 1.15), m_w: 18.0, pivot: [0.14, 0.08], mu_lin: 2.3, mu_w: 2.7,
    },
    {
      id: 'reversed_heavy', name: 'Reversed Controls + Sticky Spin', shortName: 'Reversed + Heavy', color: '#ec4899',
      desc: 'Pusher motors inverted & rotated 25° + heavy off-center spin.',
      B: scaleMat2(rot2Mat(25), -1.0), M_lin: [0.85, 0, 0, 0.85], m_w: 11.5, pivot: [-0.11, 0.12], mu_lin: 5.0, mu_w: 5.2,
    },
  ];

  // ==================== World Physics ====================
  function closestPointBox(px, py, box) {
    const dx = px - box.cx, dy = py - box.cy;
    const cx = clamp(dx, -box.hx, box.hx), cy = clamp(dy, -box.hy, box.hy);
    const qx = box.cx + cx, qy = box.cy + cy;
    const ox = px - qx, oy = py - qy;
    const distSq = ox * ox + oy * oy;
    if (distSq > 1e-12) {
      const dist = Math.sqrt(distSq);
      return { qx, qy, nx: ox / dist, ny: oy / dist, dist, inside: false };
    }
    const penX = box.hx - Math.abs(dx), penY = box.hy - Math.abs(dy);
    if (penX < penY) {
      const s = dx >= 0 ? 1 : -1;
      return { qx: box.cx + s * box.hx, qy: py, nx: s, ny: 0, dist: -penX, inside: true };
    }
    const s = dy >= 0 ? 1 : -1;
    return { qx: px, qy: box.cy + s * box.hy, nx: 0, ny: s, dist: -penY, inside: true };
  }

  function createWorld(seed, regimeIdx) {
    const rng = mulberry32(seed || 42);
    const rIdx = regimeIdx != null ? regimeIdx : 0;
    const world = {
      seed: seed || 42, rng, time: 0, regimeIdx: rIdx, regime: REGIMES[rIdx],
      px: -0.7, py: -0.5, pvx: 0, pvy: 0,
      tx: -0.35, ty: 0.0, theta: 0.5, tvx: 0, tvy: 0, omega: 0,
      gx: 0.35, gy: 0.05, gtheta: 0.0,
      inContact: false, contactFx: 0, contactFy: 0, contactTau0: 0, contactRx: 0, contactRy: 0,
      iou: 0, goalHoldTimer: 0, goalsScored: 0, goalHistory: [],
      goalSpawnTime: 0,
      gustTimer: 0, gustFx: 0, gustFy: 0, gustTau: 0, gustActive: false, gustCount: 0,
      pusherTrail: [], tTrail: [],
    };
    resetPoseAndGoal(world, true);
    return world;
  }

  function spawnGoal(world) {
    let bestGx = 0.25, bestGy = 0.0, bestGth = 0.0;
    for (let tries = 0; tries < 25; tries++) {
      const gx = (world.rng() * 2 - 1) * (OBJ_LIM_X - 0.24);
      const gy = (world.rng() * 2 - 1) * (OBJ_LIM_Y - 0.20);
      const gth = (world.rng() * 2 - 1) * Math.PI;
      const dist = Math.hypot(gx - world.tx, gy - world.ty);
      const dth = Math.abs(wrapAngle(gth - world.theta));
      bestGx = gx; bestGy = gy; bestGth = gth;
      if (dist > 0.42 && dist < 1.35 && dth > 0.65) break;
    }
    world.gx = bestGx; world.gy = bestGy; world.gtheta = bestGth;
    world.goalHoldTimer = 0;
    world.goalSpawnTime = world.time;
  }

  function resetPoseAndGoal(world, freshPusher) {
    world.tx = (world.rng() * 2 - 1) * 0.45;
    world.ty = (world.rng() * 2 - 1) * 0.30;
    world.theta = (world.rng() * 2 - 1) * Math.PI;
    world.tvx = 0; world.tvy = 0; world.omega = 0;
    if (freshPusher) {
      const ang = world.rng() * Math.PI * 2;
      world.px = clamp(world.tx + Math.cos(ang) * 0.65, -ARENA_X + 0.2, ARENA_X - 0.2);
      world.py = clamp(world.ty + Math.sin(ang) * 0.65, -ARENA_Y + 0.2, ARENA_Y - 0.2);
      world.pvx = 0; world.pvy = 0;
    }
    spawnGoal(world);
    world.iou = computeTIoU(world.tx, world.ty, world.theta, world.gx, world.gy, world.gtheta);
    world.pusherTrail = []; world.tTrail = [];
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
    const uMag = Math.hypot(uxRaw, uyRaw);
    const uScale = uMag > U_MAX ? U_MAX / uMag : 1.0;
    const ux = uxRaw * uScale, uy = uyRaw * uScale;

    const prevPvx = world.pvx, prevPvy = world.pvy;
    const prevTvx = world.tvx, prevTvy = world.tvy, prevOmega = world.omega, prevTheta = world.theta;
    const prevGx = world.gx, prevGy = world.gy, prevGth = world.gtheta;

    let gfx = 0, gfy = 0, gtau = 0;
    if (world.gustTimer > 0) {
      world.gustTimer = Math.max(0, world.gustTimer - dt);
      world.gustActive = world.gustTimer > 0;
      gfx = world.gustFx; gfy = world.gustFy; gtau = world.gustTau;
    } else { world.gustActive = false; }

    const B = reg.B;
    const paxFree = B[0] * ux + B[1] * uy - MU_PUSH * world.pvx;
    const payFree = B[2] * ux + B[3] * uy - MU_PUSH * world.pvy;

    const ct = Math.cos(world.theta), st = Math.sin(world.theta);
    const dxw = world.px - world.tx, dyw = world.py - world.ty;
    const plx = ct * dxw + st * dyw, ply = -st * dxw + ct * dyw;
    const pvLx = ct * world.pvx + st * world.pvy, pvLy = -st * world.pvx + ct * world.pvy;
    const tvLx = ct * world.tvx + st * world.tvy, tvLy = -st * world.tvx + ct * world.tvy;

    let totalFxLoc = 0, totalFyLoc = 0, totalTau0 = 0, totalWeight = 0, avgRx = 0, avgRy = 0;
    let inContact = false, maxPen = 0, pushOutLx = 0, pushOutLy = 0;

    for (let bi = 0; bi < 2; bi++) {
      const c = closestPointBox(plx, ply, T_BOXES[bi]);
      const pen = R_PUSH - c.dist;
      if (pen > 0) {
        inContact = true;
        const surfVx = tvLx - world.omega * c.qy, surfVy = tvLy + world.omega * c.qx;
        const rvx = pvLx - surfVx, rvy = pvLy - surfVy;
        const vApp = -(rvx * c.nx + rvy * c.ny);
        const fn = Math.max(0, K_CONTACT * pen + C_CONTACT * Math.max(-0.5, vApp));
        const txDir = -c.ny, tyDir = c.nx;
        const ft = clamp((rvx * txDir + rvy * tyDir) * 8.0, -MU_SLIDE * fn, MU_SLIDE * fn);
        const fx = -c.nx * fn + txDir * ft, fy = -c.ny * fn + tyDir * ft;
        const tau0 = c.qx * fy - c.qy * fx;

        totalFxLoc += fx; totalFyLoc += fy; totalTau0 += tau0;
        avgRx += c.qx * fn; avgRy += c.qy * fn; totalWeight += fn;
        if (pen > maxPen) {
          maxPen = pen;
          pushOutLx = c.nx * Math.max(0, pen - 0.052);
          pushOutLy = c.ny * Math.max(0, pen - 0.052);
        }
      }
    }
    if (totalWeight > 1e-6) { avgRx /= totalWeight; avgRy /= totalWeight; }

    const fNorm = Math.hypot(totalFxLoc, totalFyLoc);
    if (fNorm > 22.0) {
      const sc = 22.0 / fNorm;
      totalFxLoc *= sc; totalFyLoc *= sc; totalTau0 *= sc;
    }

    const cx = reg.pivot[0], cy = reg.pivot[1];
    const rcxW = ct * cx - st * cy, rcyW = st * cx + ct * cy;
    let xcw = world.tx + rcxW, ycw = world.ty + rcyW;
    let vcwX = world.tvx - world.omega * rcyW, vcwY = world.tvy + world.omega * rcxW;

    const tauEff = totalTau0 - cx * totalFyLoc + cy * totalFxLoc;
    const M = reg.M_lin;
    const aPivotLocX = M[0] * totalFxLoc + M[1] * totalFyLoc;
    const aPivotLocY = M[2] * totalFxLoc + M[3] * totalFyLoc;
    const aPivotWx = ct * aPivotLocX - st * aPivotLocY - reg.mu_lin * vcwX + gfx;
    const aPivotWy = st * aPivotLocX + ct * aPivotLocY - reg.mu_lin * vcwY + gfy;
    const alpha = reg.m_w * tauEff - reg.mu_w * world.omega + gtau;

    vcwX += aPivotWx * dt; vcwY += aPivotWy * dt;
    world.omega = clamp(world.omega + alpha * dt, -8.0, 8.0);
    xcw += vcwX * dt; ycw += vcwY * dt;
    world.theta = wrapAngle(world.theta + world.omega * dt);

    const ct2 = Math.cos(world.theta), st2 = Math.sin(world.theta);
    const rcxW2 = ct2 * cx - st2 * cy, rcyW2 = st2 * cx + ct2 * cy;
    world.tx = xcw - rcxW2; world.ty = ycw - rcyW2;
    world.tvx = vcwX + world.omega * rcyW2; world.tvy = vcwY - world.omega * rcxW2;

    let hitWall = false;
    if (world.tx < -OBJ_LIM_X) { world.tx = -OBJ_LIM_X; if (world.tvx < 0) world.tvx *= -0.15; hitWall = true; }
    if (world.tx >  OBJ_LIM_X) { world.tx =  OBJ_LIM_X; if (world.tvx > 0) world.tvx *= -0.15; hitWall = true; }
    if (world.ty < -OBJ_LIM_Y) { world.ty = -OBJ_LIM_Y; if (world.tvy < 0) world.tvy *= -0.15; hitWall = true; }
    if (world.ty >  OBJ_LIM_Y) { world.ty =  OBJ_LIM_Y; if (world.tvy > 0) world.tvy *= -0.15; hitWall = true; }

    const reactWx = -(ct * totalFxLoc - st * totalFyLoc) * 0.28;
    const reactWy = -(st * totalFxLoc + ct * totalFyLoc) * 0.28;
    world.pvx += (paxFree + reactWx) * dt;
    world.pvy += (payFree + reactWy) * dt;
    world.px += world.pvx * dt;
    world.py += world.pvy * dt;

    if (maxPen > 0.052) {
      world.px += (ct * pushOutLx - st * pushOutLy) * 0.7;
      world.py += (st * pushOutLx + ct * pushOutLy) * 0.7;
    }

    let pusherWall = false;
    const pLimX = ARENA_X - R_PUSH, pLimY = ARENA_Y - R_PUSH;
    if (world.px < -pLimX) { world.px = -pLimX; world.pvx = Math.max(0, world.pvx); pusherWall = true; }
    if (world.px >  pLimX) { world.px =  pLimX; world.pvx = Math.min(0, world.pvx); pusherWall = true; }
    if (world.py < -pLimY) { world.py = -pLimY; world.pvy = Math.max(0, world.pvy); pusherWall = true; }
    if (world.py >  pLimY) { world.py =  pLimY; world.pvy = Math.min(0, world.pvy); pusherWall = true; }

    world.inContact = inContact;
    world.contactFx = totalFxLoc; world.contactFy = totalFyLoc; world.contactTau0 = totalTau0;
    world.contactRx = avgRx; world.contactRy = avgRy;
    world.time += dt;

    const obsPax = (world.pvx - prevPvx) / dt, obsPay = (world.pvy - prevPvy) / dt;
    const obsTaWx = (world.tvx - prevTvx) / dt, obsTaWy = (world.tvy - prevTvy) / dt;
    const obsTaLocX = ct * obsTaWx + st * obsTaWy;
    const obsTaLocY = -st * obsTaWx + ct * obsTaWy;
    const obsAlpha = (world.omega - prevOmega) / dt;

    world.iou = computeTIoU(world.tx, world.ty, world.theta, world.gx, world.gy, world.gtheta);
    let scored = false, scoredIoU = 0, solveDuration = 0;
    if (world.iou >= GOAL_IOU_THRESH) {
      world.goalHoldTimer += dt;
      if (world.goalHoldTimer >= GOAL_HOLD_TIME) {
        world.goalsScored++;
        scoredIoU = world.iou;
        solveDuration = world.time - world.goalSpawnTime;
        world.goalHistory.push({ t: world.time, regime: world.regime.id, iou: scoredIoU, dur: solveDuration });
        scored = true;
        spawnGoal(world);
        world.iou = computeTIoU(world.tx, world.ty, world.theta, world.gx, world.gy, world.gtheta);
      }
    } else { world.goalHoldTimer = Math.max(0, world.goalHoldTimer - dt * 2.0); }

    if (Math.floor(world.time * 20) !== Math.floor((world.time - dt) * 20)) {
      world.pusherTrail.push([world.px, world.py]);
      world.tTrail.push([world.tx, world.ty]);
      if (world.pusherTrail.length > 55) world.pusherTrail.shift();
      if (world.tTrail.length > 55) world.tTrail.shift();
    }

    return {
      ux, uy, prevPvx, prevPvy, prevTvLocX: tvLx, prevTvLocY: tvLy, prevOmega, prevTheta,
      prevGx, prevGy, prevGth,
      plx, ply, obsPax, obsPay, obsTaLocX, obsTaLocY, obsAlpha,
      inContact, fxLoc: totalFxLoc, fyLoc: totalFyLoc, tau0: totalTau0,
      hitWall, pusherWall, scored, scoredIoU, solveDuration,
    };
  }

  // ==================== Learned Occupancy Grid + Dijkstra ====================
  function locToCell(lx, ly) {
    const gx = clamp(Math.floor((lx + GRID_HALF) / GRID_CELL), 0, GRID_N - 1);
    const gy = clamp(Math.floor((ly + GRID_HALF) / GRID_CELL), 0, GRID_N - 1);
    return { gx, gy, idx: gy * GRID_N + gx };
  }
  function cellToLoc(gx, gy) {
    return { lx: -GRID_HALF + (gx + 0.5) * GRID_CELL, ly: -GRID_HALF + (gy + 0.5) * GRID_CELL };
  }

  function updateLearnedBumpGrid(agent, obs) {
    const grid = agent.bumpGrid, plx = obs.plx, ply = obs.ply;
    if (obs.inContact) {
      const fMag = Math.hypot(obs.fxLoc, obs.fyLoc);
      if (fMag > 0.4) {
        const dirX = obs.fxLoc / fMag, dirY = obs.fyLoc / fMag;
        const pts = [
          [plx + dirX * R_PUSH, ply + dirY * R_PUSH, 0.50],
          [plx + dirX * (R_PUSH + 0.065), ply + dirY * (R_PUSH + 0.065), 0.42],
          [plx + dirX * (R_PUSH + 0.125), ply + dirY * (R_PUSH + 0.125), 0.30],
        ];
        for (let p = 0; p < pts.length; p++) {
          const [px, py, add] = pts[p];
          if (Math.abs(px) < GRID_HALF && Math.abs(py) < GRID_HALF) {
            const c = locToCell(px, py);
            const prev = grid[c.idx];
            grid[c.idx] = Math.min(1.0, prev + add);
            if (prev < 0.25 && grid[c.idx] >= 0.25) agent.mappedSolidCells++;
          }
        }
        agent.totalBumps++;
      }
    } else if (Math.abs(plx) < GRID_HALF && Math.abs(ply) < GRID_HALF) {
      const c = locToCell(plx, ply);
      grid[c.idx] = Math.max(0, grid[c.idx] - 0.03);
    }
  }

  const _dist = new Float32Array(GRID_N * GRID_N);
  const _prev = new Int16Array(GRID_N * GRID_N);
  const _vis = new Uint8Array(GRID_N * GRID_N);
  const _infCost = new Float32Array(GRID_N * GRID_N);

  function planPathOnLearnedGrid(agent, world, startLx, startLy, goalLx, goalLy) {
    const N = GRID_N, total = N * N, grid = agent.bumpGrid;
    const sc = locToCell(startLx, startLy), gc = locToCell(goalLx, goalLy);
    if (sc.idx === gc.idx) return [[goalLx, goalLy]];

    const ct = Math.cos(world.theta), st = Math.sin(world.theta);
    for (let gy = 0; gy < N; gy++) {
      for (let gx = 0; gx < N; gx++) {
        const idx = gy * N + gx;
        let maxVal = grid[idx];
        for (let dy = -2; dy <= 2; dy++) {
          const ny = gy + dy; if (ny < 0 || ny >= N) continue;
          for (let dx = -2; dx <= 2; dx++) {
            const nx = gx + dx; if (nx < 0 || nx >= N) continue;
            const d2 = dx * dx + dy * dy; if (d2 > 5) continue;
            const v = grid[ny * N + nx] * (d2 === 0 ? 1.0 : d2 <= 2 ? 0.92 : 0.72);
            if (v > maxVal) maxVal = v;
          }
        }
        const loc = cellToLoc(gx, gy);
        const wx = world.tx + ct * loc.lx - st * loc.ly;
        const wy = world.ty + st * loc.lx + ct * loc.ly;
        const wallPen = (Math.abs(wx) > ARENA_X - R_PUSH - 0.02 || Math.abs(wy) > ARENA_Y - R_PUSH - 0.02) ? 48.0 : 0;
        _infCost[idx] = maxVal * 58.0 + wallPen;
        _dist[idx] = 1e9; _prev[idx] = -1; _vis[idx] = 0;
      }
    }
    _infCost[sc.idx] *= 0.15; _infCost[gc.idx] *= 0.15;
    _dist[sc.idx] = 0;
    const dirs = [[1,0,1],[-1,0,1],[0,1,1],[0,-1,1],[1,1,1.414],[1,-1,1.414],[-1,1,1.414],[-1,-1,1.414]];

    for (let iter = 0; iter < total; iter++) {
      let u = -1, bestD = 1e8;
      for (let i = 0; i < total; i++) if (!_vis[i] && _dist[i] < bestD) { bestD = _dist[i]; u = i; }
      if (u === -1 || u === gc.idx) break;
      _vis[u] = 1;
      const ux = u % N, uy = (u - ux) / N;
      for (let d = 0; d < 8; d++) {
        const vx = ux + dirs[d][0], vy = uy + dirs[d][1];
        if (vx < 0 || vx >= N || vy < 0 || vy >= N) continue;
        const v = vy * N + vx; if (_vis[v]) continue;
        const nd = bestD + dirs[d][2] * (1.0 + _infCost[v]);
        if (nd < _dist[v]) { _dist[v] = nd; _prev[v] = u; }
      }
    }

    const rev = [];
    let cur = gc.idx, guard = 0;
    while (cur !== -1 && cur !== sc.idx && guard++ < 80) {
      const cx = cur % N, cy = (cur - cx) / N;
      const loc = cellToLoc(cx, cy);
      rev.push([loc.lx, loc.ly]);
      cur = _prev[cur];
    }
    rev.reverse();
    if (rev.length > 0) rev[rev.length - 1] = [goalLx, goalLy];
    else rev.push([goalLx, goalLy]);
    return rev;
  }

  // ==================== RLS Dynamics Helpers ====================
  function rlsUpdate2(w, P, x0, x1, y, lambda, huberDelta, lrScale) {
    const rawErr = y - (w[0] * x0 + w[1] * x1);
    const effErr = Math.abs(rawErr) > huberDelta ? (rawErr > 0 ? huberDelta : -huberDelta) : rawErr;
    const Px0 = P[0] * x0 + P[1] * x1, Px1 = P[2] * x0 + P[3] * x1;
    const denom = lambda + x0 * Px0 + x1 * Px1;
    const k0 = Px0 / denom, k1 = Px1 / denom;
    w[0] += lrScale * k0 * effErr; w[1] += lrScale * k1 * effErr;
    const invL = 1.0 / (1.0 - lrScale * (1.0 - lambda));
    P[0] = clamp((P[0] - lrScale * k0 * Px0) * invL, 1e-4, 25.0);
    P[1] = clamp((P[1] - lrScale * k0 * Px1) * invL, -15.0, 15.0);
    P[2] = clamp((P[2] - lrScale * k1 * Px0) * invL, -15.0, 15.0);
    P[3] = clamp((P[3] - lrScale * k1 * Px1) * invL, 1e-4, 25.0);
    return rawErr;
  }

  function rlsUpdate3(w, P, x0, x1, x2, y, lambda, huberDelta, lrScale) {
    const rawErr = y - (w[0] * x0 + w[1] * x1 + w[2] * x2);
    const effErr = Math.abs(rawErr) > huberDelta ? (rawErr > 0 ? huberDelta : -huberDelta) : rawErr;
    const Px0 = P[0] * x0 + P[1] * x1 + P[2] * x2;
    const Px1 = P[3] * x0 + P[4] * x1 + P[5] * x2;
    const Px2 = P[6] * x0 + P[7] * x1 + P[8] * x2;
    const denom = lambda + x0 * Px0 + x1 * Px1 + x2 * Px2;
    const k0 = Px0 / denom, k1 = Px1 / denom, k2 = Px2 / denom;
    w[0] += lrScale * k0 * effErr; w[1] += lrScale * k1 * effErr; w[2] += lrScale * k2 * effErr;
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
    return Math.max(0, x0 * (P[0]*x0+P[1]*x1+P[2]*x2) + x1 * (P[3]*x0+P[4]*x1+P[5]*x2) + x2 * (P[6]*x0+P[7]*x1+P[8]*x2));
  }

  // ==================== Dynamics Memory Slots ====================
  function createSlot(id, createdAt) {
    return {
      id, createdAt: createdAt || 0,
      Bx: [1,0], By: [0,1], PB: [1.5,0,0,1.5],
      muX: 4.8, muY: 4.8, muW: 4.8, dXw: 0, dYw: 0,
      Gx: [1,0,0], Gy: [0,1,0], Gw: [0,0,18], PG: [2.5,0,0,0,2.5,0,0,0,18],
      effObs: 0, contactObs: 0, freeObs: 0, maturity: 0, resp: 1.0,
      errSmooth: 0.3, effErrSmooth: 0.2, contactErrSmooth: 0.3, reconsolidationCount: 0,
      precisionBias: 0.0,
    };
  }

  function describeModel(m) {
    const mw = Math.max(2.0, m.Gw[2]);
    const cyHat = clamp(m.Gw[0] / mw, -0.35, 0.35);
    const cxHat = clamp(-m.Gw[1] / mw, -0.35, 0.35);
    const mLin = Math.hypot(m.Gx[0], m.Gy[0]);
    const skewDeg = Math.round((Math.atan2(m.Gy[0], m.Gx[0]) * 180) / Math.PI);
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
    return { cxHat, cyHat, skewDeg, mw, summary: tags.join(' · ') };
  }

  function slotModelDistance(a, b) {
    return Math.hypot(a.Bx[0]-b.Bx[0], a.Bx[1]-b.Bx[1], a.By[0]-b.By[0], a.By[1]-b.By[1]) * 1.4
      + Math.hypot(a.Gx[0]-b.Gx[0], a.Gx[1]-b.Gx[1], a.Gy[0]-b.Gy[0], a.Gy[1]-b.Gy[1]) * 1.2
      + Math.hypot(a.Gw[0]-b.Gw[0], a.Gw[1]-b.Gw[1]) * 0.22
      + Math.abs(a.Gw[2]-b.Gw[2]) * 0.06 + Math.abs(a.muX-b.muX) * 0.15;
  }

  function predictSlotErrors(slot, obs) {
    let errEff = null;
    if (!obs.inContact && !obs.pusherWall) {
      errEff = Math.hypot(
        obs.obsPax - (slot.Bx[0]*obs.ux + slot.Bx[1]*obs.uy - MU_PUSH*obs.prevPvx),
        obs.obsPay - (slot.By[0]*obs.ux + slot.By[1]*obs.uy - MU_PUSH*obs.prevPvy)
      );
    }
    let errFree = null, errContact = null;
    if (!obs.hitWall) {
      const freeAx = -slot.muX*obs.prevTvLocX + slot.dXw*obs.prevOmega;
      const freeAy = -slot.muY*obs.prevTvLocY + slot.dYw*obs.prevOmega;
      const freeAl = -slot.muW*obs.prevOmega;
      if (obs.inContact && Math.hypot(obs.fxLoc, obs.fyLoc) > 0.35) {
        const fx = obs.fxLoc, fy = obs.fyLoc, t0 = obs.tau0;
        const ex = obs.obsTaLocX - (freeAx + slot.Gx[0]*fx + slot.Gx[1]*fy + slot.Gx[2]*t0);
        const ey = obs.obsTaLocY - (freeAy + slot.Gy[0]*fx + slot.Gy[1]*fy + slot.Gy[2]*t0);
        const ew = (obs.obsAlpha - (freeAl + slot.Gw[0]*fx + slot.Gw[1]*fy + slot.Gw[2]*t0)) * 0.26;
        errContact = Math.sqrt(ex*ex + ey*ey + ew*ew);
      } else if (!obs.inContact) {
        if (Math.hypot(obs.prevTvLocX, obs.prevTvLocY) + 0.25*Math.abs(obs.prevOmega) > 0.08) {
          const ex = obs.obsTaLocX - freeAx, ey = obs.obsTaLocY - freeAy, ew = (obs.obsAlpha - freeAl) * 0.26;
          errFree = Math.sqrt(ex*ex + ey*ey + ew*ew);
        }
      }
    }
    return { errEff, errFree, errContact };
  }

  function updateSlot(slot, obs, weight, reconsolidating) {
    if (weight < 0.02) return;
    const plasticity = reconsolidating ? Math.max(0.68, 1.0 - 0.30*slot.maturity) : Math.max(0.015, 1.0 - 0.985*slot.maturity);
    const lr = weight * plasticity;
    const lambdaEff = 0.955 + 0.043 * slot.maturity;
    const lambdaCon = 0.945 + 0.053 * slot.maturity;

    if (!obs.inContact && !obs.pusherWall && Math.hypot(obs.ux, obs.uy) > 0.6) {
      const PBcopy = slot.PB.slice();
      rlsUpdate2(slot.Bx, slot.PB, obs.ux, obs.uy, obs.obsPax + MU_PUSH*obs.prevPvx, lambdaEff, 4.5, lr);
      rlsUpdate2(slot.By, PBcopy, obs.ux, obs.uy, obs.obsPay + MU_PUSH*obs.prevPvy, lambdaEff, 4.5, lr);
      slot.Bx[0] = clamp(slot.Bx[0], -2.2, 2.2); slot.Bx[1] = clamp(slot.Bx[1], -2.2, 2.2);
      slot.By[0] = clamp(slot.By[0], -2.2, 2.2); slot.By[1] = clamp(slot.By[1], -2.2, 2.2);
      slot.effObs += weight;
    }
    if (obs.hitWall) return;
    if (!obs.inContact) {
      const vx = obs.prevTvLocX, vy = obs.prevTvLocY, om = obs.prevOmega;
      if (Math.hypot(vx, vy) + 0.25*Math.abs(om) > 0.10) {
        const freeLr = 0.08 * lr;
        if (Math.abs(vx) > 0.08) {
          const err = clamp(obs.obsTaLocX - (-slot.muX*vx + slot.dXw*om), -4, 4);
          slot.muX = clamp(slot.muX - freeLr*err*vx/(vx*vx+0.15), 1.4, 8.5);
          slot.dXw = clamp(slot.dXw + 0.35*freeLr*err*om/(om*om+0.5) - 0.005*slot.dXw, -1.5, 1.5);
        }
        if (Math.abs(vy) > 0.08) {
          const err = clamp(obs.obsTaLocY - (-slot.muY*vy + slot.dYw*om), -4, 4);
          slot.muY = clamp(slot.muY - freeLr*err*vy/(vy*vy+0.15), 1.4, 8.5);
          slot.dYw = clamp(slot.dYw + 0.35*freeLr*err*om/(om*om+0.5) - 0.005*slot.dYw, -1.5, 1.5);
        }
        if (Math.abs(om) > 0.12) {
          const err = clamp(obs.obsAlpha - (-slot.muW*om), -8, 8);
          slot.muW = clamp(slot.muW - freeLr*err*om/(om*om+0.25), 1.6, 8.5);
        }
        slot.freeObs += weight;
      }
      return;
    }
    const fx = obs.fxLoc, fy = obs.fyLoc, t0 = obs.tau0;
    if (Math.hypot(fx, fy) > 0.45) {
      const freeAx = -slot.muX*obs.prevTvLocX + slot.dXw*obs.prevOmega;
      const freeAy = -slot.muY*obs.prevTvLocY + slot.dYw*obs.prevOmega;
      const freeAl = -slot.muW*obs.prevOmega;
      const PGx = slot.PG, PGy = slot.PG.slice(), PGw = slot.PG.slice();
      rlsUpdate3(slot.Gx, PGx, fx, fy, t0, obs.obsTaLocX - freeAx, lambdaCon, 6.0, lr);
      rlsUpdate3(slot.Gy, PGy, fx, fy, t0, obs.obsTaLocY - freeAy, lambdaCon, 6.0, lr);
      rlsUpdate3(slot.Gw, PGw, fx, fy, t0, obs.obsAlpha - freeAl, lambdaCon, 18.0, lr);
      for (let i = 0; i < 2; i++) {
        slot.Gx[i] = clamp(slot.Gx[i], -2.8, 2.8); slot.Gy[i] = clamp(slot.Gy[i], -2.8, 2.8); slot.Gw[i] = clamp(slot.Gw[i], -12, 12);
      }
      slot.Gx[2] = clamp(slot.Gx[2], -12, 12); slot.Gy[2] = clamp(slot.Gy[2], -12, 12); slot.Gw[2] = clamp(slot.Gw[2], 3.5, 42);
      slot.contactObs += weight;
    }
  }

  // ==================== Agent Creation ====================
  function createAgent(opts) {
    opts = opts || {};
    const rng = mulberry32(opts.seed || 777);
    const agent = {
      rng,
      enableFocus: opts.enableFocus !== false,
      enableSkills: opts.enableSkills !== false, // true = Demo 08 Procedural Skills; false = exact Demo 07 Baseline
      maxSlots: opts.maxSlots || 6,
      slots: [createSlot(1, 0)],
      nextSlotId: 2,
      activeSlotIdx: 0,
      lastSettledSlotId: 1,

      // Emergent Behavioral Memory (starts empty)
      bumpGrid: new Float32Array(GRID_N * GRID_N),
      mappedSolidCells: 0,
      totalBumps: 0,
      affordances: [],
      nextAffId: 1,
      maxAffordances: 14,
      ltmCount: 0,

      // Optional External Coach
      coachActive: !!opts.coachActive,
      coachSpotIdx: 0,

      // ---- Triad of Continuous Internal Modulators ----
      surprise: 0,
      effSurprise: 0,
      contactSurprise: 0,
      boredom: 0,
      focus: 0,

      // Overshoot / Sign-Reversal & Fine-Motor Telemetry
      prevAngErr: 0,
      prevPosErrX: 0,
      prevPosErrY: 0,
      minGoalCostSeen: Infinity,
      overshootCooldown: 0,
      overshootCount: 0,
      nearGoalContacts: 0,
      wasInContact: false,
      boredomInhibitingFocus: false,
      motorGainScale: 1.0,

      reconsolidating: false,
      reconsolidations: 0,
      spawns: 0,
      recalls: 0,

      bestPoseCostWindow: Infinity,
      prevPoseCost: Infinity,
      progressTimer: 0,
      lastTtx: 0, lastTty: 0, lastTth: 0,
      lastGoalKey: '',

      behaviorMode: 'poke',
      pokeAngle: rng() * Math.PI * 2,
      pokePhase: 'outer',
      pokeTimer: 0,
      pokeOffset: 0,
      pokeHistory: [],

      chosenAffIdx: -1,
      chosenAngle: 0,
      chosenStrength: 0,
      plannedPath: [],
      planCounter: 0,
      probePhase: 0,

      // ---- Demo 08: Stigmergic Procedural Skill Memory ----
      maxSkills: opts.maxSkills || 14,
      skills: [],          // fixed-register skill bank
      nextSkillId: 1,
      curSyllable: null,   // ongoing push episode being tokenized
      contactGapTimer: 0,
      eligTrace: [],       // soft-edge sliding window of recent finalized syllables (max 6)
      activeSkill: null,   // currently executing skill state { skillId, rootSkillId, stepIdx, ... }
      skillCooldowns: {},  // { [skillId]: expireTime }
      lastLookaheadSkillId: -1,

      // Skill telemetry & live event log
      skillsCreated: 0,
      skillsChained: 0,
      skillsCompiled: 0,
      skillsEvicted: 0,
      skillInvocations: 0,
      skillCompletions: 0,
      skillAborts: 0,
      skillAssistedSolves: 0,
      skillEvents: [],     // recent human-readable milestones for UI

      modeText: 'Blank slate: exploring around object to discover contact...',
      stageLabel: 'Stage 1: Blank-Slate Discovery',
      predictedEndPose: null,
      blendedModel: null,
    };
    agent.blendedModel = blendModel(agent);
    return agent;
  }

  function blendModel(agent) {
    if (agent.slots.length === 1) {
      const s = agent.slots[0];
      return {
        Bx: s.Bx.slice(), By: s.By.slice(), muX: s.muX, muY: s.muY, muW: s.muW, dXw: s.dXw, dYw: s.dYw,
        Gx: s.Gx.slice(), Gy: s.Gy.slice(), Gw: s.Gw.slice(), PG: s.PG.slice(),
        precisionBias: s.precisionBias,
      };
    }
    const out = { Bx:[0,0], By:[0,0], muX:0, muY:0, muW:0, dXw:0, dYw:0, Gx:[0,0,0], Gy:[0,0,0], Gw:[0,0,0], PG:[0,0,0,0,0,0,0,0,0], precisionBias:0 };
    let wSum = 0;
    for (let i = 0; i < agent.slots.length; i++) {
      const s = agent.slots[i], w = s.resp; wSum += w;
      out.Bx[0]+=w*s.Bx[0]; out.Bx[1]+=w*s.Bx[1]; out.By[0]+=w*s.By[0]; out.By[1]+=w*s.By[1];
      out.muX+=w*s.muX; out.muY+=w*s.muY; out.muW+=w*s.muW; out.dXw+=w*s.dXw; out.dYw+=w*s.dYw;
      out.precisionBias += w * s.precisionBias;
      for (let k=0;k<3;k++){ out.Gx[k]+=w*s.Gx[k]; out.Gy[k]+=w*s.Gy[k]; out.Gw[k]+=w*s.Gw[k]; }
      for (let k=0;k<9;k++) out.PG[k]+=w*s.PG[k];
    }
    if (wSum > 1e-6) {
      const inv = 1/wSum;
      out.Bx[0]*=inv; out.Bx[1]*=inv; out.By[0]*=inv; out.By[1]*=inv;
      out.muX*=inv; out.muY*=inv; out.muW*=inv; out.dXw*=inv; out.dYw*=inv;
      out.precisionBias *= inv;
      for (let k=0;k<3;k++){ out.Gx[k]*=inv; out.Gy[k]*=inv; out.Gw[k]*=inv; }
      for (let k=0;k<9;k++) out.PG[k]*=inv;
    }
    return out;
  }

  // ==================== Affordance Discovery (STM -> LTM) ====================
  function updateAffordances(agent, world, obs, prevCost, curCost) {
    const affs = agent.affordances;
    if (obs.inContact && !obs.hitWall) {
      const fMag = Math.hypot(obs.fxLoc, obs.fyLoc);
      const tAccel = Math.hypot(obs.obsTaLocX, obs.obsTaLocY) + 0.25 * Math.abs(obs.obsAlpha);
      if (fMag > 0.65 && tAccel > 0.35) {
        const nx = -obs.fxLoc / fMag, ny = -obs.fyLoc / fMag;
        const rx = clamp(obs.plx - nx * (R_PUSH + 0.004), -0.42, 0.42);
        const ry = clamp(obs.ply - ny * (R_PUSH + 0.004), -0.45, 0.32);

        let matchIdx = -1, bestMatchDist = 1e9;
        for (let i = 0; i < affs.length; i++) {
          const a = affs[i];
          const d = Math.hypot(a.rx - rx, a.ry - ry);
          if (d < 0.145 && (a.nx * nx + a.ny * ny) > 0.72 && d < bestMatchDist) {
            bestMatchDist = d; matchIdx = i;
          }
        }
        const helpedGoal = curCost < prevCost - 0.0008;
        if (matchIdx >= 0) {
          const a = affs[matchIdx];
          const alpha = a.strength >= 0.65 ? 0.015 : 0.08;
          a.rx = (1 - alpha) * a.rx + alpha * rx; a.ry = (1 - alpha) * a.ry + alpha * ry;
          const nnx = (1 - alpha) * a.nx + alpha * nx, nny = (1 - alpha) * a.ny + alpha * ny;
          const nl = Math.hypot(nnx, nny) || 1;
          a.nx = nnx / nl; a.ny = nny / nl;
          a.sx = a.rx + a.nx * (R_PUSH + 0.075); a.sy = a.ry + a.ny * (R_PUSH + 0.075);
          a.lastUsedAt = world.time; a.uses++;
          if (helpedGoal) { a.helpfulUses++; a.strength = Math.min(1.0, a.strength + 0.025); }
          else if (agent.coachActive) a.strength = Math.max(a.strength, Math.min(0.85, a.strength + 0.014));
          else if (a.strength < 0.60) a.strength = Math.min(0.60, a.strength + 0.004);
        } else if (affs.length < agent.maxAffordances) {
          affs.push({
            id: agent.nextAffId++, rx, ry, nx, ny,
            sx: rx + nx * (R_PUSH + 0.075), sy: ry + ny * (R_PUSH + 0.075),
            strength: agent.coachActive ? 0.42 : 0.30, uses: 1, helpfulUses: helpedGoal ? 1 : 0,
            recentVisits: 0, createdAt: world.time, lastUsedAt: world.time,
            source: agent.coachActive ? 'coach' : 'self',
          });
        }
      }
    }
    let ltm = 0;
    for (let i = affs.length - 1; i >= 0; i--) {
      const a = affs[i];
      a.recentVisits *= 0.992;
      if (a.strength >= 0.65) ltm++;
      else if (world.time - a.lastUsedAt > 10.0) {
        a.strength -= DT * 0.014;
        if (a.strength < 0.08 && affs.length > 3) {
          affs.splice(i, 1);
          if (agent.chosenAffIdx === i) agent.chosenAffIdx = -1;
          else if (agent.chosenAffIdx > i) agent.chosenAffIdx--;
        }
      }
    }
    agent.ltmCount = ltm;
    const compiledCnt = agent.skills.filter(s => s.tier === 'compiled').length;
    const chainedCnt = agent.skills.filter(s => s.tier === 'chained').length;
    if (agent.coachActive) agent.stageLabel = 'Coached Learning (' + affs.length + ' spots, ' + agent.skills.length + ' skills)';
    else if (affs.length < 4) agent.stageLabel = 'Stage 1: Blank-Slate Discovery (' + affs.length + ' spots found)';
    else if (agent.enableSkills && (compiledCnt > 0 || chainedCnt > 0)) {
      agent.stageLabel = 'Stage 4: Procedural Mastery (' + compiledCnt + ' compiled, ' + chainedCnt + ' chained, ' + agent.skills.length + '/' + agent.maxSkills + ' regs)';
    } else if (agent.enableSkills && agent.skills.length >= 2) {
      agent.stageLabel = 'Stage 3: Accumulating Skill Fragments (' + agent.skills.length + '/' + agent.maxSkills + ' registers)';
    } else if (ltm < 4) agent.stageLabel = 'Stage 2: Building STM -> LTM Spots (' + affs.length + ' spots, ' + ltm + ' LTM)';
    else agent.stageLabel = 'Stage 3: Autonomous Push-T (' + ltm + ' LTM spots, ' + agent.slots.length + ' physics cards)';
  }

  // ==================== Demo 08: Stigmergic Procedural Skill Memory ====================
  function logSkillEvent(agent, t, kind, text) {
    agent.skillEvents.push({ t, kind, text });
    if (agent.skillEvents.length > 14) agent.skillEvents.shift();
  }

  function cloneStep(st) {
    return {
      rx: st.rx, ry: st.ry, nx: st.nx, ny: st.ny,
      angOff: st.angOff, effort: st.effort,
      maxDur: st.maxDur,
      endRel: st.endRel ? { rx: st.endRel.rx, ry: st.endRel.ry, dth: st.endRel.dth } : null,
    };
  }

  function describePatchZone(rx, ry, nx, ny) {
    if (ry > 0.08 && ny > 0.5) return 'TopBar';
    if (ry > 0.04 && rx < -0.18 && nx < -0.5) return 'L-Wing';
    if (ry > 0.04 && rx > 0.18 && nx > 0.5) return 'R-Wing';
    if (ry > -0.02 && ny < -0.5) return rx < 0 ? 'L-Under' : 'R-Under';
    if (ry < -0.28 && ny < -0.5) return 'StemTip';
    if (nx < -0.5) return 'L-Stem';
    if (nx > 0.5) return 'R-Stem';
    return 'Edge';
  }

  function describeSkillName(entryRel, steps, callSkillId) {
    const d = Math.hypot(entryRel.rx, entryRel.ry);
    const deg = Math.round(Math.abs(entryRel.dth) * 180 / Math.PI);
    let base;
    if (d < 0.24 && deg < 34) base = 'Fine Dock';
    else if (d < 0.34 && deg >= 34 && deg < 110) base = 'Tilt & Tuck ' + deg + '°';
    else if (deg >= 110 && d < 0.55) base = 'Pivot Flip ' + deg + '°';
    else if (deg >= 110) base = 'Flip & Sweep ' + deg + '°';
    else if (d >= 0.52 && deg >= 38) base = 'Sweep & Rotate ' + deg + '°';
    else if (d >= 0.52) base = 'Cross-Table Sweep';
    else base = 'Slide & Align ' + deg + '°';
    if (callSkillId != null) return base + ' → S' + callSkillId;
    return base;
  }

  function findSkillById(agent, id) {
    for (let i = 0; i < agent.skills.length; i++) {
      if (agent.skills[i].id === id) return agent.skills[i];
    }
    return null;
  }

  function getActiveSlotId(agent) {
    const s = agent.slots[agent.activeSlotIdx];
    return s ? s.id : 1;
  }

  function getSkillRegimeConf(skill, slotId) {
    if (skill.regimeConf[slotId] != null) return skill.regimeConf[slotId];
    // Global-geometry optimistic transfer into an unseen dynamics regime
    // ("try your stair-climbing gait on the hill first, then adapt if surprised")
    return clamp(0.46 + 0.34 * skill.pheromone, 0.36, 0.78);
  }

  function setSkillRegimeConf(skill, slotId, val) {
    skill.regimeConf[slotId] = clamp(val, 0.06, 1.0);
  }

  function matchAffordanceForStep(agent, world, step) {
    const affs = agent.affordances;
    const ct = Math.cos(world.theta), st = Math.sin(world.theta);
    let bestIdx = -1, bestScore = 1e9;
    for (let i = 0; i < affs.length; i++) {
      const a = affs[i];
      const d = Math.hypot(a.rx - step.rx, a.ry - step.ry);
      const dot = a.nx * step.nx + a.ny * step.ny;
      if (d > 0.19 || dot < 0.62) continue;
      // Check staging point isn't jammed into arena wall
      const swx = world.tx + ct * a.sx - st * a.sy;
      const swy = world.ty + st * a.sx + ct * a.sy;
      if (Math.abs(swx) > ARENA_X - R_PUSH - 0.02 || Math.abs(swy) > ARENA_Y - R_PUSH - 0.02) continue;
      const sc = d + 0.15 * (1 - dot) - (a.strength >= 0.65 ? 0.02 : 0);
      if (sc < bestScore) { bestScore = sc; bestIdx = i; }
    }
    return bestIdx;
  }

  function stepsGeomCompatible(sA, sB) {
    if (!sA || !sB) return false;
    const d = Math.hypot(sA.rx - sB.rx, sA.ry - sB.ry);
    const dot = sA.nx * sB.nx + sA.ny * sB.ny;
    return d < 0.18 && dot > 0.65;
  }

  function computeSkillRetention(skill, nowTime, slotId) {
    const conf = getSkillRegimeConf(skill, slotId);
    let bestConf = conf;
    const keys = Object.keys(skill.regimeConf);
    for (let i = 0; i < keys.length; i++) {
      if (skill.regimeConf[keys[i]] > bestConf) bestConf = skill.regimeConf[keys[i]];
    }
    const ageUnused = Math.max(0, nowTime - skill.lastUsedAt);
    const stalenessPen = ageUnused > 45 ? Math.min(0.45, (ageUnused - 45) * 0.0045) : 0;
    // Protect basics that get invoked standalone often; allow absorbed-only intermediates to yield!
    const standaloneShield = 0.28 * Math.min(1.0, skill.standaloneSuccesses / 3.5);
    const absorbedDiscount = (skill.absorbedCount > 0 && skill.standaloneUses < 2) ? 0.24 : 0.0;
    const tierBonus = skill.tier === 'compiled' ? 0.14 : skill.tier === 'chained' ? 0.08 : skill.tier === 'basic' ? 0.05 : 0.0;
    return skill.pheromone * (0.45 + 0.55 * bestConf) + standaloneShield + tierBonus - absorbedDiscount - stalenessPen;
  }

  function tryCompileChainedSkill(agent, world, skill) {
    if (skill.tier !== 'chained' || skill.callSkillId == null) return false;
    if (skill.pheromone < 0.48 || (skill.reinforcements < 2 && skill.standaloneSuccesses < 1)) return false;
    const sub = findSkillById(agent, skill.callSkillId);
    if (!sub) return false;
    const totalLen = skill.steps.length + sub.steps.length;
    if (totalLen > 4) return false;

    // Flatten/absorb sub-skill's steps directly into this skill so it becomes self-contained!
    const appended = sub.steps.map(cloneStep);
    skill.steps = skill.steps.concat(appended);
    const oldSubId = skill.callSkillId;
    skill.callSkillId = sub.callSkillId; // usually null -> fully compiled!
    if (skill.callSkillId == null) {
      skill.tier = 'compiled';
      skill.exitRel = { rx: sub.exitRel.rx, ry: sub.exitRel.ry, dth: sub.exitRel.dth };
      skill.expectedCostDrop = Math.max(skill.expectedCostDrop, sub.expectedCostDrop + 0.04);
      skill.entryRadius = Math.min(0.52, Math.max(skill.entryRadius, 0.40));
      skill.name = describeSkillName(skill.entryRel, skill.steps, null);
      sub.absorbedCount++;
      agent.skillsCompiled++;
      logSkillEvent(agent, world.time, 'compile', 'S' + skill.id + ' compiled (' + skill.steps.length + '-step) absorbing S' + oldSubId);
      return true;
    }
    return false;
  }

  function depositOrReinforceSkill(agent, world, cand) {
    if (!cand || !cand.steps || cand.steps.length === 0) return null;
    const slotId = getActiveSlotId(agent);
    const reward = clamp(cand.reward || 0.5, 0.15, 1.0);

    // Search for matching register in fixed skill bank
    let match = null, bestDist = 1e9;
    for (let i = 0; i < agent.skills.length; i++) {
      const s = agent.skills[i];
      if ((s.callSkillId || null) !== (cand.callSkillId || null)) continue;
      if (!stepsGeomCompatible(s.steps[0], cand.steps[0])) continue;
      const d = relPoseDist(s.entryRel, cand.entryRel);
      const tol = Math.max(0.40, s.entryRadius + 0.06);
      if (d < tol && d < bestDist) {
        bestDist = d;
        match = s;
      }
    }

    if (match) {
      const alpha = match.pheromone > 0.65 ? 0.14 : 0.24;
      match.entryRel.rx = (1 - alpha) * match.entryRel.rx + alpha * cand.entryRel.rx;
      match.entryRel.ry = (1 - alpha) * match.entryRel.ry + alpha * cand.entryRel.ry;
      match.entryRel.dth = wrapAngle(match.entryRel.dth + alpha * wrapAngle(cand.entryRel.dth - match.entryRel.dth));
      match.exitRel.rx = (1 - alpha) * match.exitRel.rx + alpha * cand.exitRel.rx;
      match.exitRel.ry = (1 - alpha) * match.exitRel.ry + alpha * cand.exitRel.ry;
      match.exitRel.dth = wrapAngle(match.exitRel.dth + alpha * wrapAngle(cand.exitRel.dth - match.exitRel.dth));
      match.expectedCostDrop = (1 - alpha) * match.expectedCostDrop + alpha * cand.costDrop;
      if (bestDist > match.entryRadius * 0.60) {
        match.entryRadius = Math.min(0.52, match.entryRadius + 0.025);
      }

      // Blend overlapping steps smoothly
      const mLen = Math.min(match.steps.length, cand.steps.length);
      for (let k = 0; k < mLen; k++) {
        const ms = match.steps[k], cs = cand.steps[k];
        if (stepsGeomCompatible(ms, cs)) {
          ms.rx = (1 - alpha) * ms.rx + alpha * cs.rx;
          ms.ry = (1 - alpha) * ms.ry + alpha * cs.ry;
          const nnx = (1 - alpha) * ms.nx + alpha * cs.nx;
          const nny = (1 - alpha) * ms.ny + alpha * cs.ny;
          const nl = Math.hypot(nnx, nny) || 1;
          ms.nx = nnx / nl; ms.ny = nny / nl;
          ms.angOff = (1 - alpha) * ms.angOff + alpha * cs.angOff;
          ms.effort = (1 - alpha) * ms.effort + alpha * cs.effort;
          ms.maxDur = clamp((1 - alpha) * ms.maxDur + alpha * cs.maxDur, 0.25, 1.25);
        }
      }

      match.pheromone = clamp(match.pheromone + 0.22 * reward, 0, 1.0);
      const curC = getSkillRegimeConf(match, slotId);
      setSkillRegimeConf(match, slotId, curC + 0.16 * reward);
      match.reinforcements++;
      match.lastUsedAt = world.time;
      if (cand.solvesGoal) match.solvesCount++;

      if (match.tier === 'fragment' && (match.pheromone >= 0.42 || match.reinforcements >= 2)) {
        match.tier = 'basic';
        logSkillEvent(agent, world.time, 'basic', 'S' + match.id + ' promoted to Basic (' + match.name + ')');
      }
      if (match.tier === 'chained') {
        tryCompileChainedSkill(agent, world, match);
      }
      match.name = describeSkillName(match.entryRel, match.steps, match.callSkillId);
      return match;
    }

    // New candidate skill! Check fixed register bank capacity
    const initPher = clamp(0.24 + 0.26 * reward, 0.22, 0.56);
    if (agent.skills.length >= agent.maxSkills) {
      let weakIdx = -1, weakScore = Infinity;
      for (let i = 0; i < agent.skills.length; i++) {
        const s = agent.skills[i];
        if (agent.activeSkill && (agent.activeSkill.skillId === s.id || agent.activeSkill.rootSkillId === s.id)) continue;
        const sc = computeSkillRetention(s, world.time, slotId);
        if (sc < weakScore) { weakScore = sc; weakIdx = i; }
      }
      if (weakIdx === -1 || (weakScore > initPher + 0.14 && weakScore > 0.34)) {
        return null;
      }
      const evicted = agent.skills[weakIdx];
      agent.skills.splice(weakIdx, 1);
      agent.skillsEvicted++;
      for (let i = 0; i < agent.skills.length; i++) {
        if (agent.skills[i].callSkillId === evicted.id) {
          agent.skills[i].callSkillId = null;
          agent.skills[i].tier = 'basic';
          agent.skills[i].name = describeSkillName(agent.skills[i].entryRel, agent.skills[i].steps, null);
        }
      }
      logSkillEvent(agent, world.time, 'evict', 'Evicted S' + evicted.id + ' (' + evicted.tier + ') to free register');
    }

    const tier = cand.callSkillId != null ? 'chained' : (initPher >= 0.44 ? 'basic' : 'fragment');
    const skill = {
      id: agent.nextSkillId++,
      tier,
      name: describeSkillName(cand.entryRel, cand.steps, cand.callSkillId || null),
      entryRel: { rx: cand.entryRel.rx, ry: cand.entryRel.ry, dth: cand.entryRel.dth },
      entryRadius: 0.38,
      exitRel: { rx: cand.exitRel.rx, ry: cand.exitRel.ry, dth: cand.exitRel.dth },
      expectedCostDrop: cand.costDrop,
      steps: cand.steps.map(cloneStep),
      callSkillId: cand.callSkillId || null,
      pheromone: initPher,
      regimeConf: {},
      reinforcements: 1,
      standaloneUses: 0,
      standaloneSuccesses: 0,
      solvesCount: cand.solvesGoal ? 1 : 0,
      absorbedCount: 0,
      createdAt: world.time,
      lastUsedAt: world.time,
    };
    setSkillRegimeConf(skill, slotId, clamp(0.46 + 0.28 * reward, 0.42, 0.78));
    agent.skills.push(skill);
    agent.skillsCreated++;
    if (tier === 'chained') {
      agent.skillsChained++;
      logSkillEvent(agent, world.time, 'chain', 'Chained S' + skill.id + ': ' + skill.name);
    } else if (tier === 'basic') {
      logSkillEvent(agent, world.time, 'basic', 'Learned S' + skill.id + ': ' + skill.name);
    }
    return skill;
  }

  function makeStepFromSyllable(syl) {
    return {
      rx: syl.rx, ry: syl.ry, nx: syl.nx, ny: syl.ny,
      angOff: clamp(syl.angOff, -0.30, 0.30),
      effort: clamp(syl.effort, 0.35, 5.4),
      maxDur: clamp(syl.duration * 1.15, 0.28, 1.15),
      endRel: { rx: syl.endRel.rx, ry: syl.endRel.ry, dth: syl.endRel.dth },
    };
  }

  function finalizeCurrentSyllable(agent, world, endRel, endCost, endIoU, scored) {
    const cur = agent.curSyllable;
    agent.curSyllable = null;
    if (!cur || cur.dur < 0.065 || cur.tDisp < 0.012) return null;

    const syl = {
      startRel: cur.startRel,
      endRel: { rx: endRel.rx, ry: endRel.ry, dth: endRel.dth },
      startCost: cur.startCost,
      endCost,
      endIoU,
      rx: cur.rx, ry: cur.ry, nx: cur.nx, ny: cur.ny,
      angOff: cur.angOffSum / cur.dur,
      effort: clamp(cur.effortSum / cur.dur, 0.35, 5.4),
      duration: cur.dur,
      endTime: world.time,
      skillId: cur.skillId,
      fromBoredom: cur.fromBoredom,
    };

    // Merge consecutive syllables on the exact same body-frame patch within 0.45s
    const trace = agent.eligTrace;
    if (trace.length > 0 && syl.skillId == null) {
      const prev = trace[trace.length - 1];
      if (prev.skillId == null && (world.time - prev.endTime) < 0.55 && stepsGeomCompatible(prev, syl) && (prev.duration + syl.duration) < 1.55) {
        const w1 = prev.duration, w2 = syl.duration, wt = w1 + w2;
        prev.rx = (prev.rx * w1 + syl.rx * w2) / wt;
        prev.ry = (prev.ry * w1 + syl.ry * w2) / wt;
        const nnx = prev.nx * w1 + syl.nx * w2, nny = prev.ny * w1 + syl.ny * w2;
        const nl = Math.hypot(nnx, nny) || 1;
        prev.nx = nnx / nl; prev.ny = nny / nl;
        prev.angOff = (prev.angOff * w1 + syl.angOff * w2) / wt;
        prev.effort = (prev.effort * w1 + syl.effort * w2) / wt;
        prev.duration = wt;
        prev.endRel = syl.endRel;
        prev.endCost = syl.endCost;
        prev.endIoU = syl.endIoU;
        prev.endTime = syl.endTime;
        return prev;
      }
    }

    trace.push(syl);
    if (trace.length > 6) trace.shift();

    // Stigmergic Trigger A: Significant mid-workspace breakthrough (even before scoring!)
    if (!scored && syl.skillId == null) {
      const drop1 = syl.startCost - syl.endCost;
      if (drop1 >= 0.095 && syl.endCost < syl.startCost * 0.72) {
        depositOrReinforceSkill(agent, world, {
          entryRel: syl.startRel,
          exitRel: syl.endRel,
          costDrop: drop1,
          steps: [makeStepFromSyllable(syl)],
          callSkillId: null,
          reward: clamp(drop1 * 2.2, 0.30, 0.60),
          solvesGoal: false,
        });
      }
      // Two-step breakthrough sequence (e.g., Boredom flip + slide!)
      if (trace.length >= 2) {
        const p0 = trace[trace.length - 2];
        const age = syl.endTime - p0.endTime;
        const drop2 = p0.startCost - syl.endCost;
        if (age < 4.5 && !stepsGeomCompatible(p0, syl) && drop2 >= 0.14 && syl.endCost < p0.startCost * 0.65) {
          depositOrReinforceSkill(agent, world, {
            entryRel: p0.startRel,
            exitRel: syl.endRel,
            costDrop: drop2,
            steps: [makeStepFromSyllable(p0), makeStepFromSyllable(syl)],
            callSkillId: null,
            reward: clamp(drop2 * 1.9, 0.36, 0.68),
            solvesGoal: false,
          });
        }
      }
    }
    return syl;
  }

  function reinforceFromGoalSolve(agent, world, scoredRel, scoredIoU) {
    const trace = agent.eligTrace;
    if (trace.length === 0) return;
    const now = world.time;

    // 1. Did the solve finish via an active skill, preceded by a lead-in syllable? -> BACKWARD CHAIN!
    const last = trace[trace.length - 1];
    if (last.skillId != null) {
      const tailSkill = findSkillById(agent, last.skillId);
      if (tailSkill && tailSkill.steps.length <= 3) {
        // Find most recent distinct lead-in syllable before this skill fired
        for (let i = trace.length - 2; i >= 0; i--) {
          const lead = trace[i];
          if (lead.skillId === last.skillId) continue;
          const age = now - lead.endTime;
          if (age > 6.5) break;
          if (relPoseDist(lead.startRel, tailSkill.entryRel) > 0.16) {
            const w = Math.exp(-age / 5.5);
            depositOrReinforceSkill(agent, world, {
              entryRel: lead.startRel,
              exitRel: scoredRel,
              costDrop: Math.max(0.08, lead.startCost),
              steps: [makeStepFromSyllable(lead)],
              callSkillId: tailSkill.id,
              reward: clamp(0.85 * w, 0.42, 0.92),
              solvesGoal: true,
            });
            break;
          }
        }
      }
    }

    // 2. Endgame basic pattern (last 1 or 2 distinct syllables in soft-edge sliding window)
    const freshSeq = [];
    for (let i = trace.length - 1; i >= 0 && freshSeq.length < 3; i--) {
      const s = trace[i];
      if (now - s.endTime > 7.5) break;
      if (freshSeq.length === 0 || !stepsGeomCompatible(freshSeq[freshSeq.length - 1], s)) {
        freshSeq.push(s);
      }
    }
    freshSeq.reverse();

    if (freshSeq.length >= 1) {
      // Short endgame skill (last 1-2 syllables)
      const tail = freshSeq.slice(Math.max(0, freshSeq.length - 2));
      const age = now - tail[0].endTime;
      const w = Math.exp(-age / 6.0);
      depositOrReinforceSkill(agent, world, {
        entryRel: tail[0].startRel,
        exitRel: scoredRel,
        costDrop: Math.max(0.05, tail[0].startCost),
        steps: tail.map(makeStepFromSyllable),
        callSkillId: null,
        reward: clamp(0.95 * w, 0.50, 1.0),
        solvesGoal: true,
      });

      // Also check if an earlier setup syllable leads into an ALREADY-trusted endgame skill!
      if (freshSeq.length >= 2) {
        const lead = freshSeq[0];
        const nextEntry = freshSeq[1].startRel;
        let matchingTail = null, bestD = 0.30;
        for (let i = 0; i < agent.skills.length; i++) {
          const sk = agent.skills[i];
          if (sk.pheromone < 0.40 || sk.steps.length > 3) continue;
          const d = relPoseDist(sk.entryRel, nextEntry);
          if (d < bestD && stepsGeomCompatible(sk.steps[0], freshSeq[1]) && relPoseDist(lead.startRel, sk.entryRel) > 0.16) {
            bestD = d; matchingTail = sk;
          }
        }
        if (matchingTail) {
          const ageL = now - lead.endTime;
          const wL = Math.exp(-ageL / 6.0);
          depositOrReinforceSkill(agent, world, {
            entryRel: lead.startRel,
            exitRel: scoredRel,
            costDrop: Math.max(0.08, lead.startCost),
            steps: [makeStepFromSyllable(lead)],
            callSkillId: matchingTail.id,
            reward: clamp(0.80 * wL, 0.42, 0.88),
            solvesGoal: true,
          });
        }
      }
    }
  }

  function updateSkillSystem(agent, world, obs, prevCost, curCost, tMove) {
    if (!agent.enableSkills) return;

    // 1. Slow staleness decay for unused skills in the fixed bank
    for (let i = agent.skills.length - 1; i >= 0; i--) {
      const s = agent.skills[i];
      const unusedFor = world.time - s.lastUsedAt;
      if (unusedFor > 35.0) {
        const decayRate = unusedFor > 85.0 ? 0.0045 : 0.0018;
        s.pheromone = Math.max(0.05, s.pheromone - DT * decayRate);
      }
      // Prune completely decayed unused fragments when bank has other skills
      if (s.pheromone < 0.12 && unusedFor > 60.0 && agent.skills.length > 3 &&
          (!agent.activeSkill || (agent.activeSkill.skillId !== s.id && agent.activeSkill.rootSkillId !== s.id))) {
        agent.skills.splice(i, 1);
        agent.skillsEvicted++;
      }
    }

    // 2. If a goal was just scored, finalize active syllable & fire strong stigmergic reinforcement!
    if (obs.scored) {
      const scoredRel = computeRelGoal(world.tx, world.ty, world.theta, obs.prevGx, obs.prevGy, obs.prevGth);
      finalizeCurrentSyllable(agent, world, scoredRel, 0.0, obs.scoredIoU || 0.80, true);

      if (agent.activeSkill) {
        const sk = findSkillById(agent, agent.activeSkill.skillId);
        const rootSk = findSkillById(agent, agent.activeSkill.rootSkillId);
        const slotId = getActiveSlotId(agent);
        if (sk) {
          sk.standaloneSuccesses++;
          sk.solvesCount++;
          sk.pheromone = clamp(sk.pheromone + 0.12, 0, 1);
          setSkillRegimeConf(sk, slotId, getSkillRegimeConf(sk, slotId) + 0.18);
          sk.lastUsedAt = world.time;
        }
        if (rootSk && rootSk !== sk) {
          rootSk.standaloneSuccesses++;
          rootSk.solvesCount++;
          rootSk.pheromone = clamp(rootSk.pheromone + 0.16, 0, 1);
          setSkillRegimeConf(rootSk, slotId, getSkillRegimeConf(rootSk, slotId) + 0.20);
          rootSk.lastUsedAt = world.time;
          tryCompileChainedSkill(agent, world, rootSk);
        }
        agent.skillCompletions++;
        agent.skillAssistedSolves++;
        agent.activeSkill = null;
      } else {
        for (let i = agent.eligTrace.length - 1; i >= 0; i--) {
          if (world.time - agent.eligTrace[i].endTime > 8.5) break;
          if (agent.eligTrace[i].skillId != null) { agent.skillAssistedSolves++; break; }
        }
      }

      reinforceFromGoalSolve(agent, world, scoredRel, obs.scoredIoU || 0.80);
      agent.eligTrace = [];
      agent.contactGapTimer = 0;
      return;
    }

    // 3. Segment ongoing continuous contact into natural motor syllables
    const curRel = computeRelGoal(world.tx, world.ty, world.theta, world.gx, world.gy, world.gtheta);
    const fMag = Math.hypot(obs.fxLoc, obs.fyLoc);
    if (obs.inContact && !obs.hitWall && fMag > 0.45) {
      agent.contactGapTimer = 0;
      const nx = -obs.fxLoc / fMag, ny = -obs.fyLoc / fMag;
      const rx = clamp(obs.plx - nx * (R_PUSH + 0.004), -0.42, 0.42);
      const ry = clamp(obs.ply - ny * (R_PUSH + 0.004), -0.45, 0.32);

      const cur = agent.curSyllable;
      const activeSkId = agent.activeSkill ? agent.activeSkill.skillId : null;
      if (cur) {
        const samePatch = Math.hypot(cur.rx - rx, cur.ry - ry) < 0.16 && (cur.nx * nx + cur.ny * ny) > 0.65;
        const sameSkill = cur.skillId === activeSkId;
        if (!samePatch || !sameSkill || cur.dur >= 1.25) {
          finalizeCurrentSyllable(agent, world, curRel, curCost, world.iou, false);
        }
      }

      if (!agent.curSyllable) {
        agent.curSyllable = {
          startRel: { rx: curRel.rx, ry: curRel.ry, dth: curRel.dth },
          startCost: prevCost,
          rx, ry, nx, ny,
          angOffSum: agent.chosenAngle * DT,
          effortSum: fMag * DT,
          dur: DT,
          tDisp: tMove,
          skillId: activeSkId,
          fromBoredom: agent.boredom > 0.45,
        };
      } else {
        const c = agent.curSyllable;
        const a = 0.08;
        c.rx = (1 - a) * c.rx + a * rx; c.ry = (1 - a) * c.ry + a * ry;
        const nnx = (1 - a) * c.nx + a * nx, nny = (1 - a) * c.ny + a * ny;
        const nl = Math.hypot(nnx, nny) || 1;
        c.nx = nnx / nl; c.ny = nny / nl;
        c.angOffSum += agent.chosenAngle * DT;
        c.effortSum += fMag * DT;
        c.dur += DT;
        c.tDisp += tMove;
      }
    } else if (agent.curSyllable) {
      agent.contactGapTimer += DT;
      if (agent.contactGapTimer > 0.28) {
        finalizeCurrentSyllable(agent, world, curRel, curCost, world.iou, false);
        agent.contactGapTimer = 0;
      }
    }

    // 4. Monitor currently executing procedural skill (closed-loop step progress & surprise abort!)
    if (agent.activeSkill) {
      const as = agent.activeSkill;
      as.stepTimer += DT;
      if (obs.inContact && fMag > 0.45) as.contactTimer += DT;

      const sk = findSkillById(agent, as.skillId);
      const rootSk = findSkillById(agent, as.rootSkillId);
      const slotId = getActiveSlotId(agent);

      // Surprise / Gust / Divergence Abort (NEVER pushes blindly!)
      const allowSlack = (as.stepIdx === 0 && sk && (sk.steps.length > 1 || sk.callSkillId != null)) ? 0.045 : 0.025;
      const diverged = curCost > as.stepStartCost + allowSlack;
      const timedOut = as.stepTimer > 2.35 && as.contactTimer < 0.05;
      const surprised = agent.surprise > 0.50 || world.gustActive || agent.boredom > 0.72;

      if (!sk || diverged || timedOut || surprised) {
        if (sk) {
          // Decay confidence ONLY for the active dynamics regime (global geometry stays intact!)
          const oldC = getSkillRegimeConf(sk, slotId);
          setSkillRegimeConf(sk, slotId, oldC * (surprised ? 0.62 : 0.74));
          agent.skillCooldowns[sk.id] = world.time + 3.2;
        }
        if (rootSk && rootSk !== sk) {
          const oldR = getSkillRegimeConf(rootSk, slotId);
          setSkillRegimeConf(rootSk, slotId, oldR * 0.74);
          agent.skillCooldowns[rootSk.id] = world.time + 3.2;
        }
        agent.skillAborts++;
        agent.activeSkill = null;
        return;
      }

      // Check step completion -> advance to next step or chained sub-skill!
      const step = sk.steps[as.stepIdx];
      const stepImproved = curCost < as.stepStartCost - 0.018;
      const reachedEndRel = step.endRel ? relPoseDist(curRel, step.endRel) < 0.16 : false;
      const stepDone = (as.contactTimer >= step.maxDur) ||
                       (as.contactTimer >= 0.22 && reachedEndRel) ||
                       (as.contactTimer >= Math.max(0.28, step.maxDur * 0.62) && stepImproved && as.stepIdx < sk.steps.length - 1);

      if (stepDone) {
        if (as.stepIdx + 1 < sk.steps.length) {
          as.stepIdx++;
          as.stepTimer = 0;
          as.contactTimer = 0;
          as.stepStartCost = curCost;
        } else if (sk.callSkillId != null) {
          const nextSk = findSkillById(agent, sk.callSkillId);
          if (nextSk && relPoseDist(curRel, nextSk.entryRel) < nextSk.entryRadius + 0.14) {
            as.skillId = nextSk.id;
            as.stepIdx = 0;
            as.stepTimer = 0;
            as.contactTimer = 0;
            as.stepStartCost = curCost;
            nextSk.lastUsedAt = world.time;
          } else {
            finishActiveSkill(agent, world, as, curCost, slotId);
          }
        } else {
          finishActiveSkill(agent, world, as, curCost, slotId);
        }
      }
    }
  }

  function finishActiveSkill(agent, world, as, curCost, slotId) {
    const sk = findSkillById(agent, as.skillId);
    const rootSk = findSkillById(agent, as.rootSkillId);
    const totalDrop = as.startCost - curCost;
    const succeeded = totalDrop > 0.030 || world.iou >= GOAL_IOU_THRESH;

    if (succeeded) {
      agent.skillCompletions++;
      if (sk) {
        sk.standaloneSuccesses++;
        sk.pheromone = clamp(sk.pheromone + 0.08, 0, 1);
        setSkillRegimeConf(sk, slotId, getSkillRegimeConf(sk, slotId) + 0.12);
        sk.lastUsedAt = world.time;
      }
      if (rootSk && rootSk !== sk) {
        rootSk.standaloneSuccesses++;
        rootSk.pheromone = clamp(rootSk.pheromone + 0.13, 0, 1);
        setSkillRegimeConf(rootSk, slotId, getSkillRegimeConf(rootSk, slotId) + 0.16);
        rootSk.lastUsedAt = world.time;
        tryCompileChainedSkill(agent, world, rootSk);
      }
      // Backward-chaining reinforcement if a reactive lead-in syllable dropped us into this skill!
      if (rootSk && rootSk.steps.length <= 3 && agent.eligTrace.length >= 1) {
        for (let i = agent.eligTrace.length - 1; i >= 0; i--) {
          const lead = agent.eligTrace[i];
          if (lead.skillId != null) continue;
          const age = world.time - lead.endTime;
          if (age > 4.5) break;
          if (relPoseDist(lead.startRel, rootSk.entryRel) > 0.18 && (lead.startCost - curCost) > 0.08) {
            const curRel = computeRelGoal(world.tx, world.ty, world.theta, world.gx, world.gy, world.gtheta);
            depositOrReinforceSkill(agent, world, {
              entryRel: lead.startRel,
              exitRel: curRel,
              costDrop: lead.startCost - curCost,
              steps: [makeStepFromSyllable(lead)],
              callSkillId: rootSk.id,
              reward: clamp(0.65 * Math.exp(-age / 5.0), 0.35, 0.72),
              solvesGoal: false,
            });
            break;
          }
        }
      }
    } else if (sk) {
      setSkillRegimeConf(sk, slotId, getSkillRegimeConf(sk, slotId) * 0.82);
      agent.skillCooldowns[sk.id] = world.time + 2.2;
    }
    agent.activeSkill = null;
  }

  // ==================== Focus / Fine-Motor Homeostasis ====================
  function updateFocusModulator(agent, world, obs, curCost, tMove) {
    const dist = Math.hypot(world.tx - world.gx, world.ty - world.gy);
    const angErr = wrapAngle(world.theta - world.gtheta);
    const posErrX = world.tx - world.gx;
    const posErrY = world.ty - world.gy;
    const inOvershootZone = (dist < 0.28 && Math.abs(angErr) < 0.72) || world.iou >= 0.36;
    const stayFocusedZone = (dist < 0.34 && Math.abs(angErr) < 0.85) || world.iou >= 0.30;
    const activeSlot = agent.slots[agent.activeSlotIdx];

    if (agent.overshootCooldown > 0) agent.overshootCooldown = Math.max(0, agent.overshootCooldown - DT);

    if (inOvershootZone && obs.inContact && !agent.wasInContact) {
      agent.nearGoalContacts++;
    }
    agent.wasInContact = obs.inContact;

    let overshotNow = false;
    if (inOvershootZone && agent.overshootCooldown <= 0 && !agent.coachActive) {
      const angFlipped = (agent.prevAngErr * angErr < 0) && Math.abs(agent.prevAngErr) > 0.035 && Math.abs(angErr) > 0.030;
      const posDot = posErrX * agent.prevPosErrX + posErrY * agent.prevPosErrY;
      const posFlipped = posDot < -0.0005 && Math.hypot(agent.prevPosErrX, agent.prevPosErrY) > 0.025;
      const closeBounce = world.iou >= 0.42 && agent.minGoalCostSeen < 0.025 && (curCost > agent.minGoalCostSeen + 0.006);

      if (angFlipped || posFlipped || closeBounce) {
        overshotNow = true;
        agent.overshootCount++;
        agent.overshootCooldown = 0.45;
        if (closeBounce) agent.minGoalCostSeen = curCost;
      }
    }

    if (curCost < agent.minGoalCostSeen) agent.minGoalCostSeen = curCost;
    agent.prevAngErr = angErr;
    agent.prevPosErrX = posErrX;
    agent.prevPosErrY = posErrY;

    if (!agent.enableFocus) {
      agent.focus = 0;
      agent.motorGainScale = 1.0;
      agent.boredomInhibitingFocus = false;
      return;
    }

    agent.boredomInhibitingFocus = false;

    if (obs.scored) {
      if (activeSlot) {
        activeSlot.precisionBias = clamp(0.75 * activeSlot.precisionBias + 0.25 * Math.min(0.50, agent.focus), 0, 0.50);
      }
      agent.focus = 0;
    } else if (!stayFocusedZone || agent.coachActive) {
      agent.focus = Math.max(0, agent.focus - DT * 1.6);
    } else {
      const inCloseZone = (dist < 0.18 && Math.abs(angErr) < 0.48) || world.iou >= 0.42;
      const learnedFloor = (inCloseZone && activeSlot) ? activeSlot.precisionBias : 0;
      if (agent.focus < learnedFloor && agent.boredom < 0.28) {
        agent.focus = Math.min(learnedFloor, agent.focus + DT * 0.65);
      }

      if (overshotNow) {
        agent.focus = clamp(agent.focus + 0.34, 0, 1);
        if (activeSlot) {
          activeSlot.precisionBias = clamp(activeSlot.precisionBias + 0.03, 0, 0.50);
        }
      }

      if (world.iou >= 0.48 && agent.nearGoalContacts >= 2 && agent.boredom < 0.28) {
        agent.focus = clamp(agent.focus + DT * 0.16, 0, 0.85);
      }

      if (agent.boredom > 0.22 && agent.focus > 0.05) {
        agent.boredomInhibitingFocus = true;
        agent.focus = Math.max(0, agent.focus - DT * 1.25 * agent.boredom);
        if (activeSlot && agent.boredom > 0.42 && tMove < 0.0020) {
          activeSlot.precisionBias = Math.max(0, activeSlot.precisionBias - DT * 0.14);
        }
      }
    }

    agent.motorGainScale = 1.0 / (1.0 + 1.5 * agent.focus);
  }

  // ==================== Agent Learning Step ====================
  function learnAgent(agent, world, obs) {
    updateLearnedBumpGrid(agent, obs);
    const curCost = computePoseCost(world.tx, world.ty, world.theta, world.gx, world.gy, world.gtheta);
    const prevCost = Number.isFinite(agent.prevPoseCost) ? agent.prevPoseCost : curCost;
    updateAffordances(agent, world, obs, prevCost, curCost);
    agent.prevPoseCost = curCost;

    // Soft-MOSAIC SE(2) Dynamics
    const slots = agent.slots;
    let minErr = Infinity;
    for (let i = 0; i < slots.length; i++) {
      const s = slots[i], e = predictSlotErrors(s, obs);
      let stepErr = null;
      if (e.errEff != null) { const c = Math.min(e.errEff, 5); s.effErrSmooth = 0.86*s.effErrSmooth + 0.14*c; stepErr = c*0.45; }
      if (e.errContact != null) { const c = Math.min(e.errContact, 6); s.contactErrSmooth = 0.85*s.contactErrSmooth + 0.15*c; stepErr = stepErr != null ? Math.max(stepErr, c) : c; }
      else if (e.errFree != null) { const c = Math.min(e.errFree, 3.5); s.contactErrSmooth = 0.94*s.contactErrSmooth + 0.06*c; if (stepErr == null) stepErr = c*0.5; }
      if (stepErr != null) s.errSmooth = 0.85*s.errSmooth + 0.15*stepErr;
      const sc = 0.55*s.effErrSmooth + s.contactErrSmooth;
      if (sc < minErr) minErr = sc;
    }

    if (slots.length === 1) { slots[0].resp = 1.0; agent.activeSlotIdx = 0; }
    else {
      let sumExp = 0; const exps = new Array(slots.length);
      for (let i = 0; i < slots.length; i++) {
        exps[i] = Math.exp(-(0.55*slots[i].effErrSmooth + slots[i].contactErrSmooth - minErr) / 0.36);
        sumExp += exps[i];
      }
      let topIdx = 0, topResp = -1, rSum = 0;
      for (let i = 0; i < slots.length; i++) {
        slots[i].resp = 0.80*slots[i].resp + 0.20*(exps[i]/sumExp);
        rSum += slots[i].resp;
        if (slots[i].resp > topResp) { topResp = slots[i].resp; topIdx = i; }
      }
      for (let i = 0; i < slots.length; i++) slots[i].resp /= rSum;
      agent.activeSlotIdx = topIdx;
      const settled = slots[topIdx];
      if (settled.resp > 0.65 && settled.id !== agent.lastSettledSlotId) {
        if (settled.maturity > 0.55 && world.time - settled.createdAt > 4.0) agent.recalls++;
        agent.lastSettledSlotId = settled.id;
      }
    }

    const active = slots[agent.activeSlotIdx];
    agent.effSurprise = 0.88*agent.effSurprise + 0.12*clamp((active.effErrSmooth - 0.35)/2.2, 0, 1);
    agent.contactSurprise = 0.85*agent.contactSurprise + 0.15*clamp((active.contactErrSmooth - 0.42)/2.3, 0, 1);
    agent.surprise = 0.88*agent.surprise + 0.12*Math.max(agent.effSurprise, agent.contactSurprise);

    // Decoupled True Boredom
    const goalKey = world.gx.toFixed(2)+','+world.gy.toFixed(2)+','+world.gtheta.toFixed(2);
    if (goalKey !== agent.lastGoalKey) {
      agent.lastGoalKey = goalKey;
      agent.bestPoseCostWindow = curCost;
      agent.minGoalCostSeen = curCost;
      agent.nearGoalContacts = 0;
      agent.progressTimer = 0;
      agent.boredom = Math.max(0, agent.boredom - 0.5);
      agent.focus = Math.max(0, agent.focus * 0.25);
      for (let i = 0; i < agent.affordances.length; i++) agent.affordances[i].recentVisits = 0;
      if (agent.enableSkills && !obs.scored) {
        agent.activeSkill = null;
        agent.curSyllable = null;
        agent.eligTrace = [];
      }
    }

    const tMove = Math.hypot(world.tx - agent.lastTtx, world.ty - agent.lastTty) + 0.25*Math.abs(wrapAngle(world.theta - agent.lastTth));
    agent.lastTtx = world.tx; agent.lastTty = world.ty; agent.lastTth = world.theta;
    if (curCost > agent.bestPoseCostWindow) agent.bestPoseCostWindow += (curCost - agent.bestPoseCostWindow) * DT * 0.22;
    if (curCost < agent.bestPoseCostWindow - 0.008) {
      agent.bestPoseCostWindow = curCost; agent.progressTimer = 0; agent.boredom = Math.max(0, agent.boredom - DT*0.75);
    } else if (agent.behaviorMode === 'poke') { agent.progressTimer = 0; }
    else {
      agent.progressTimer += DT;
      if (agent.progressTimer > 1.8) agent.boredom = clamp(agent.boredom + DT*(tMove < 0.0020 ? 0.40 : 0.20), 0, 1);
      else agent.boredom = Math.max(0, agent.boredom - DT*0.08);
    }

    // Update Focus / Fine-Motor Modulator
    updateFocusModulator(agent, world, obs, curCost, tMove);

    // Update Stigmergic Procedural Skill Bank (Demo 08!)
    updateSkillSystem(agent, world, obs, prevCost, curCost, tMove);

    // Reconsolidation
    const wasRecon = agent.reconsolidating;
    agent.reconsolidating = false;
    if ((active.maturity > 0.35 && agent.boredom > 0.42 && agent.surprise > 0.25) ||
        (active.maturity > 0.50 && agent.surprise > 0.50 && slots.length >= agent.maxSlots)) {
      agent.reconsolidating = true;
      if (!wasRecon && active.maturity > 0.55) { active.reconsolidationCount++; agent.reconsolidations++; }
      active.maturity = Math.max(0.22, active.maturity - DT*0.9);
      active.PG[0] = Math.max(active.PG[0], 2.2); active.PG[4] = Math.max(active.PG[4], 2.2); active.PG[8] = Math.max(active.PG[8], 14.0);
      active.dXw *= 0.94; active.dYw *= 0.94;
    }

    if (slots.length < agent.maxSlots) {
      let allConfusedAndMature = true, anyImmature = false;
      for (let i = 0; i < slots.length; i++) {
        if (slots[i].maturity < 0.62 || slots[i].contactObs < 50) anyImmature = true;
        if (Math.max(slots[i].effErrSmooth*0.85, slots[i].contactErrSmooth) < 1.08) allConfusedAndMature = false;
      }
      if (!anyImmature && allConfusedAndMature && agent.surprise > 0.46) {
        const fresh = createSlot(agent.nextSlotId++, world.time);
        fresh.resp = 0.85; fresh.errSmooth = 0.35; fresh.effErrSmooth = 0.30; fresh.contactErrSmooth = 0.35;
        for (let i = 0; i < slots.length; i++) slots[i].resp *= 0.15;
        slots.push(fresh); agent.activeSlotIdx = slots.length - 1; agent.lastSettledSlotId = fresh.id; agent.spawns++;
      }
    }

    for (let i = 0; i < slots.length; i++) {
      const s = slots[i], isRec = agent.reconsolidating && i === agent.activeSlotIdx;
      updateSlot(s, obs, s.resp, isRec);
      if (!isRec && s.resp > 0.55 && s.effErrSmooth < 0.85 && s.contactErrSmooth < 0.95 && s.effObs > 28 && s.contactObs > 32) {
        s.maturity = Math.min(1.0, s.maturity + DT*0.24);
      }
    }
    if (slots.length > 2) {
      for (let i = 0; i < slots.length; i++) {
        if (slots[i].maturity < 0.7) continue;
        for (let j = i + 1; j < slots.length; j++) {
          if (slots[j].maturity < 0.7) continue;
          if (slotModelDistance(slots[i], slots[j]) < 0.42) {
            slots[i].resp = Math.min(1, slots[i].resp + slots[j].resp);
            slots.splice(j, 1);
            if (agent.activeSlotIdx >= slots.length) agent.activeSlotIdx = i;
            break;
          }
        }
      }
    }
    agent.blendedModel = blendModel(agent);
  }

  // ==================== Forward Rollout & Planners ====================
  function simulateAffordancePushFrom(state, model, aff, angOff, fMag, horizonSteps) {
    const pushAng = Math.atan2(-aff.ny, -aff.nx) + angOff;
    const fx = Math.cos(pushAng)*fMag, fy = Math.sin(pushAng)*fMag, tau0 = aff.rx*fy - aff.ry*fx;
    let tx = state.tx, ty = state.ty, th = state.th;
    let vxL = Math.cos(th)*state.tvx + Math.sin(th)*state.tvy;
    let vyL = -Math.sin(th)*state.tvx + Math.cos(th)*state.tvy, om = state.omega;
    const subDt = 0.065, Gx = model.Gx, Gy = model.Gy, Gw = model.Gw;
    const cAx = Gx[0]*fx+Gx[1]*fy+Gx[2]*tau0, cAy = Gy[0]*fx+Gy[1]*fy+Gy[2]*tau0, cAl = Gw[0]*fx+Gw[1]*fy+Gw[2]*tau0;
    const activeSteps = Math.ceil(horizonSteps * 0.72);
    for (let s = 0; s < horizonSteps; s++) {
      const ap = s < activeSteps ? 1 : 0;
      vxL += (ap*cAx - model.muX*vxL + model.dXw*om)*subDt;
      vyL += (ap*cAy - model.muY*vyL + model.dYw*om)*subDt;
      om = clamp(om + (ap*cAl - model.muW*om)*subDt, -7, 7);
      const ct = Math.cos(th), st = Math.sin(th);
      tx += (ct*vxL - st*vyL)*subDt; ty += (st*vxL + ct*vyL)*subDt; th = wrapAngle(th + om*subDt);
    }
    const ctF = Math.cos(th), stF = Math.sin(th);
    const tvx = ctF*vxL - stF*vyL, tvy = stF*vxL + ctF*vyL;
    return { tx, ty, th, tvx, tvy, omega: om, fx, fy, tau0 };
  }

  function simulateAffordancePush(world, model, aff, angOff, fMag, horizonSteps) {
    return simulateAffordancePushFrom(
      { tx: world.tx, ty: world.ty, th: world.theta, tvx: world.tvx, tvy: world.tvy, omega: world.omega },
      model, aff, angOff, fMag, horizonSteps
    );
  }

  function startCuriousPoke(agent, world) {
    agent.behaviorMode = 'poke'; agent.pokePhase = 'outer'; agent.pokeTimer = 2.4;
    agent.activeSkill = null;
    agent.boredom = Math.max(0.15, agent.boredom * 0.35);
    const affs = agent.affordances;
    let bestAng = agent.rng()*Math.PI*2, bestOff = (agent.rng()*2-1)*0.16, bestNov = -Infinity;
    const ct = Math.cos(world.theta), st = Math.sin(world.theta);
    for (let k = 0; k < 16; k++) {
      const ang = (k/16)*Math.PI*2 + (agent.rng()-0.5)*0.25, off = (agent.rng()*2-1)*0.18;
      let minD = Math.PI;
      for (let i = 0; i < affs.length; i++) { const d = Math.abs(wrapAngle(ang - Math.atan2(affs[i].sy, affs[i].sx))); if (d < minD) minD = d; }
      let recentPen = 0;
      for (let i = 0; i < agent.pokeHistory.length; i++) { const d = Math.abs(wrapAngle(ang - agent.pokeHistory[i])); if (d < 0.55) recentPen += (0.55 - d); }
      const ox = Math.cos(ang)*0.52, oy = Math.sin(ang)*0.52;
      const wx = world.tx + ct*ox - st*oy, wy = world.ty + st*ox + ct*oy;
      const wallPen = (Math.abs(wx) > ARENA_X-R_PUSH-0.04 || Math.abs(wy) > ARENA_Y-R_PUSH-0.04) ? -3 : 0;
      const nov = minD - 0.7*recentPen + wallPen + agent.rng()*0.15;
      if (nov > bestNov) { bestNov = nov; bestAng = ang; bestOff = off; }
    }
    agent.pokeAngle = bestAng; agent.pokeOffset = bestOff;
    agent.pokeHistory.push(bestAng); if (agent.pokeHistory.length > 8) agent.pokeHistory.shift();
  }

  function planCoachGuidance(agent, world) {
    agent.activeSkill = null;
    const ct = Math.cos(world.theta), st = Math.sin(world.theta), model = agent.blendedModel;
    const closeFine = Math.hypot(world.tx-world.gx, world.ty-world.gy) < 0.28 && Math.abs(wrapAngle(world.theta-world.gtheta)) < 0.55;
    const fMag = closeFine ? 1.8 : 4.2;
    let bestIdx = 0, bestScore = Infinity;
    for (let i = 0; i < COACH_SPOTS.length; i++) {
      const sp = COACH_SPOTS[i], sx = sp.rx + sp.nx*(R_PUSH+0.075), sy = sp.ry + sp.ny*(R_PUSH+0.075);
      const swx = world.tx + ct*sx - st*sy, swy = world.ty + st*sx + ct*sy;
      if (Math.abs(swx) > ARENA_X-R_PUSH-0.03 || Math.abs(swy) > ARENA_Y-R_PUSH-0.03) continue;
      const sim = simulateAffordancePush(world, model, sp, 0, fMag, 5);
      const predCost = computePoseCost(sim.tx, sim.ty, sim.th, world.gx, world.gy, world.gtheta);
      let knownUses = 0;
      for (let j = 0; j < agent.affordances.length; j++) {
        const a = agent.affordances[j];
        if (Math.hypot(a.rx-sp.rx, a.ry-sp.ry) < 0.16 && (a.nx*sp.nx+a.ny*sp.ny) > 0.7) knownUses += a.uses;
      }
      const sc = predCost + (knownUses < 12 ? -0.14 : knownUses < 35 ? -0.04 : 0.0);
      if (sc < bestScore) { bestScore = sc; bestIdx = i; }
    }
    agent.coachSpotIdx = bestIdx;
    agent.chosenStrength = world.iou >= GOAL_IOU_THRESH ? 0 : fMag;
    agent.behaviorMode = 'coach';
    agent.modeText = 'Coach guiding hand (' + agent.affordances.length + ' spots, ' + agent.skills.length + ' skill fragments)';
  }

  function optimizeMacroStepAction(agent, world, aff, step, nextRelTarget, strengths, angles, horizonSteps, inFineRange) {
    const model = agent.blendedModel;
    const curAngErr = wrapAngle(world.theta - world.gtheta);
    const curPosErrX = world.tx - world.gx;
    const curPosErrY = world.ty - world.gy;

    let bestSc = Infinity, bestAng = step.angOff, bestStr = strengths[0], bestSim = null, bestPredCost = Infinity;
    for (let ai = 0; ai < angles.length; ai++) {
      for (let si = 0; si < strengths.length; si++) {
        const sim = simulateAffordancePush(world, model, aff, angles[ai], strengths[si], horizonSteps);
        const predCost = computePoseCost(sim.tx, sim.ty, sim.th, world.gx, world.gy, world.gtheta);
        let wallCost = 0;
        const ox = Math.abs(sim.tx) - (OBJ_LIM_X - 0.06), oy = Math.abs(sim.ty) - (OBJ_LIM_Y - 0.06);
        if (ox > 0) wallCost += 1.6 * ox * ox + 0.25 * ox;
        if (oy > 0) wallCost += 1.6 * oy * oy + 0.25 * oy;

        let overPen = 0;
        if (agent.enableFocus && agent.focus > 0.15 && inFineRange) {
          const pAngErr = wrapAngle(sim.th - world.gtheta);
          if (curAngErr * pAngErr < 0 && Math.abs(pAngErr) > 0.025) overPen += 0.020 * agent.focus * Math.abs(pAngErr);
          const pDot = (sim.tx - world.gx) * curPosErrX + (sim.ty - world.gy) * curPosErrY;
          if (pDot < -0.0004) overPen += 0.012 * agent.focus;
        }

        // Intermediate macro step aims smoothly toward the NEXT step's relative entry pose (multi-step setup!)
        // Final macro step aims directly at the target pose with Focus protection!
        let objCost = predCost;
        if (nextRelTarget) {
          const simRel = computeRelGoal(sim.tx, sim.ty, sim.th, world.gx, world.gy, world.gtheta);
          const subD = relPoseDist(simRel, nextRelTarget);
          objCost = 0.55 * predCost + 0.45 * subD * subD;
        }

        // Gentle prior toward the skill's learned angle & effort band
        const priorPen = 0.003 * Math.abs(angles[ai] - step.angOff) + 0.0012 * Math.abs(strengths[si] - step.effort);
        const sc = objCost + wallCost + overPen + priorPen;
        if (sc < bestSc) {
          bestSc = sc; bestAng = angles[ai]; bestStr = strengths[si]; bestSim = sim; bestPredCost = predCost;
        }
      }
    }
    return { ang: bestAng, str: bestStr, sim: bestSim, predCost: bestPredCost };
  }

  function getNextStepTargetRel(agent, sk, stepIdx) {
    if (stepIdx + 1 < sk.steps.length) {
      return sk.steps[stepIdx].endRel || null;
    }
    if (sk.callSkillId != null) {
      const sub = findSkillById(agent, sk.callSkillId);
      if (sub) return sub.entryRel;
    }
    return null;
  }

  function continueActiveProceduralSkill(agent, world, inFineRange, strengths, angles, horizonSteps) {
    if (!agent.enableSkills || !agent.activeSkill || agent.boredom > 0.56 || agent.surprise > 0.45) {
      agent.activeSkill = null;
      return false;
    }
    const sk = findSkillById(agent, agent.activeSkill.skillId);
    if (!sk || agent.activeSkill.stepIdx >= sk.steps.length) {
      agent.activeSkill = null;
      return false;
    }
    const step = sk.steps[agent.activeSkill.stepIdx];
    const affIdx = matchAffordanceForStep(agent, world, step);
    if (affIdx < 0) {
      agent.activeSkill = null;
      return false;
    }
    const aff = agent.affordances[affIdx];
    const nextTarget = getNextStepTargetRel(agent, sk, agent.activeSkill.stepIdx);
    const opt = optimizeMacroStepAction(agent, world, aff, step, nextTarget, strengths, angles, horizonSteps, inFineRange);
    agent.behaviorMode = 'macro';
    agent.chosenAffIdx = affIdx;
    agent.chosenAngle = opt.ang;
    agent.chosenStrength = opt.str;
    agent.predictedEndPose = opt.sim;
    if (world.inContact) aff.recentVisits += 0.05;
    const rootSk = findSkillById(agent, agent.activeSkill.rootSkillId) || sk;
    const stepTag = (agent.activeSkill.stepIdx + 1) + '/' + sk.steps.length;
    const tierTag = rootSk.tier.toUpperCase();
    agent.modeText = tierTag + ' S' + rootSk.id + ' [' + stepTag + ']: ' + rootSk.name;
    return true;
  }

  function resolveSkillSteps(agent, sk) {
    const out = sk.steps.slice();
    if (sk.callSkillId != null) {
      const sub = findSkillById(agent, sk.callSkillId);
      if (sub) {
        for (let i = 0; i < sub.steps.length && out.length < 3; i++) out.push(sub.steps[i]);
      }
    }
    return out;
  }

  function tryCompeteProceduralSkills(agent, world, curCost, pAng, bestReactiveIdx, bestReactiveAngle, bestReactiveStr, bestReactiveSim, inFineRange, strengths, angles, horizonSteps) {
    // Stage gate: wait until basic contact affordances have matured (ltmCount >= 4)
    if (!agent.enableSkills || agent.skills.length === 0 || agent.ltmCount < 4 || agent.boredom > 0.56 || agent.surprise > 0.45) {
      return false;
    }
    if (bestReactiveIdx < 0 || !bestReactiveSim) return false;

    const model = agent.blendedModel;
    const slotId = getActiveSlotId(agent);
    const curRel = computeRelGoal(world.tx, world.ty, world.theta, world.gx, world.gy, world.gtheta);

    // Apples-to-apples 2-step reactive yardstick: what happens if the reactive planner keeps pushing its best patch?
    const reactAff = agent.affordances[bestReactiveIdx];
    const reactArc0 = Math.abs(wrapAngle(Math.atan2(reactAff.sy, reactAff.sx) - pAng));
    const reactStep2 = simulateAffordancePushFrom(bestReactiveSim, model, reactAff, bestReactiveAngle, bestReactiveStr, horizonSteps);
    const react1Cost = computePoseCost(bestReactiveSim.tx, bestReactiveSim.ty, bestReactiveSim.th, world.gx, world.gy, world.gtheta);
    const react2Cost = Math.min(react1Cost, computePoseCost(reactStep2.tx, reactStep2.ty, reactStep2.th, world.gx, world.gy, world.gtheta));
    const reactiveYardstick = react2Cost + 0.008 * reactArc0;

    let bestSk = null, bestAff0 = -1, bestOpt0 = null, bestSkillScore = reactiveYardstick - 0.010;

    for (let i = 0; i < agent.skills.length; i++) {
      const sk = agent.skills[i];
      const seq = resolveSkillSteps(agent, sk);
      // Only genuine multi-step strategies (2+ steps or chained) compete via multi-step mental rollout!
      if (seq.length < 2) continue;
      if (sk.pheromone < 0.36 || sk.expectedCostDrop < 0.05) continue;
      if ((agent.skillCooldowns[sk.id] || 0) > world.time) continue;
      const conf = getSkillRegimeConf(sk, slotId);
      if (conf < 0.46) continue;

      const d = relPoseDist(curRel, sk.entryRel);
      if (d > sk.entryRadius) continue;

      const skEntryDist = Math.hypot(sk.entryRel.rx, sk.entryRel.ry);
      if (world.iou >= 0.64 && skEntryDist > 0.28) continue;

      const affIdx0 = matchAffordanceForStep(agent, world, seq[0]);
      if (affIdx0 < 0) continue;
      const affIdx1 = matchAffordanceForStep(agent, world, seq[1]);
      if (affIdx1 < 0) continue;

      const aff0 = agent.affordances[affIdx0];
      const aff1 = agent.affordances[affIdx1];
      const nextTarget = getNextStepTargetRel(agent, sk, 0);
      const opt0 = optimizeMacroStepAction(agent, world, aff0, seq[0], nextTarget, strengths, angles, horizonSteps, inFineRange);

      // Step 0 safety: don't shove into a wall
      if (Math.abs(opt0.sim.tx) > OBJ_LIM_X - 0.04 || Math.abs(opt0.sim.ty) > OBJ_LIM_Y - 0.04) continue;

      // Mental rollout of Step 1 (and Step 2 if compiled 3-step!) from opt0.sim using the ACTIVE dynamics card!
      const s1Str = inFineRange ? clamp(seq[1].effort * 0.6, 0.35, 2.6) : clamp(seq[1].effort, 1.0, 5.2);
      let simEnd = simulateAffordancePushFrom(opt0.sim, model, aff1, seq[1].angOff, s1Str, horizonSteps);
      let orbitCost = 0.008 * Math.abs(wrapAngle(Math.atan2(aff0.sy, aff0.sx) - pAng))
                    + 0.010 * Math.abs(wrapAngle(Math.atan2(aff1.sy, aff1.sx) - Math.atan2(aff0.sy, aff0.sx)));

      if (seq.length >= 3) {
        const affIdx2 = matchAffordanceForStep(agent, world, seq[2]);
        if (affIdx2 >= 0) {
          const aff2 = agent.affordances[affIdx2];
          const s2Str = clamp(seq[2].effort, 0.6, 4.4);
          simEnd = simulateAffordancePushFrom(simEnd, model, aff2, seq[2].angOff, s2Str, Math.max(4, horizonSteps - 1));
          orbitCost += 0.009 * Math.abs(wrapAngle(Math.atan2(aff2.sy, aff2.sx) - Math.atan2(aff1.sy, aff1.sx)));
        }
      }

      if (Math.abs(simEnd.tx) > OBJ_LIM_X - 0.04 || Math.abs(simEnd.ty) > OBJ_LIM_Y - 0.04) continue;

      const endCost = computePoseCost(simEnd.tx, simEnd.ty, simEnd.th, world.gx, world.gy, world.gtheta);
      const tierBoost = sk.tier === 'compiled' ? 0.016 : sk.tier === 'chained' ? 0.012 : 0.008;
      const trustBonus = tierBoost * sk.pheromone * conf;
      const skillScore = endCost + orbitCost - trustBonus;

      if (skillScore < bestSkillScore) {
        bestSkillScore = skillScore;
        bestSk = sk;
        bestAff0 = affIdx0;
        bestOpt0 = opt0;
      }
    }

    if (!bestSk) return false;

    bestSk.standaloneUses++;
    bestSk.lastUsedAt = world.time;
    agent.skillInvocations++;
    agent.activeSkill = {
      skillId: bestSk.id,
      rootSkillId: bestSk.id,
      stepIdx: 0,
      stepTimer: 0,
      contactTimer: 0,
      startCost: curCost,
      stepStartCost: curCost,
    };
    agent.behaviorMode = 'macro';
    agent.chosenAffIdx = bestAff0;
    agent.chosenAngle = bestOpt0.ang;
    agent.chosenStrength = bestOpt0.str;
    agent.predictedEndPose = bestOpt0.sim;
    agent.modeText = bestSk.tier.toUpperCase() + ' S' + bestSk.id + ' [1/' + bestSk.steps.length + ']: ' + bestSk.name;
    return true;
  }

  function planBehavior(agent, world) {
    if (agent.coachActive) { planCoachGuidance(agent, world); return; }
    const affs = agent.affordances, model = agent.blendedModel;
    const curCost = computePoseCost(world.tx, world.ty, world.theta, world.gx, world.gy, world.gtheta);
    if (world.iou >= GOAL_IOU_THRESH) {
      agent.behaviorMode = 'skill'; agent.chosenStrength = 0;
      agent.predictedEndPose = { tx: world.tx, ty: world.ty, th: world.theta };
      agent.modeText = 'Holding T-block in target (' + Math.round(world.iou * 100) + '% match)';
      return;
    }
    if (agent.behaviorMode === 'poke' && agent.pokeTimer > 0) return;
    if (affs.length === 0) {
      startCuriousPoke(agent, world);
      agent.modeText = 'Blank slate: poking around object to discover contact!';
      return;
    }

    const ct = Math.cos(world.theta), st = Math.sin(world.theta);
    const plx = ct*(world.px-world.tx)+st*(world.py-world.ty), ply = -st*(world.px-world.tx)+ct*(world.py-world.ty);
    const pAng = Math.atan2(ply, plx);
    const distToGoal = Math.hypot(world.tx-world.gx, world.ty-world.gy);
    const angToGoal = Math.abs(wrapAngle(world.theta-world.gtheta));
    const veryClose = distToGoal < 0.14 && angToGoal < 0.34;
    const closeFine = distToGoal < 0.32 && angToGoal < 0.65;

    const gScale = agent.enableFocus ? (1.0 / (1.0 + 1.3 * agent.focus)) : 1.0;
    const inFineRange = veryClose || world.iou >= 0.42 || (closeFine && agent.focus > 0.25);

    let strengths;
    if (agent.enableFocus && agent.focus > 0.15 && inFineRange) {
      strengths = [0.22 * gScale, 0.52 * gScale, 1.15 * gScale, 2.2 * gScale];
    } else {
      strengths = veryClose
        ? [0.42, 1.0, 2.0]
        : closeFine
        ? [1.0, 2.3, 4.0]
        : [2.6, 5.4];
    }

    const angles = [-0.26, 0.0, 0.26];
    const horizonSteps = veryClose ? 4 : closeFine ? 5 : 7;

    // Demo 08: If already executing a committed multi-step skill, drive its current step closed-loop!
    if (agent.enableSkills && agent.activeSkill && continueActiveProceduralSkill(agent, world, inFineRange, strengths, angles, horizonSteps)) {
      return;
    }
    const infoWeight = 0.006*agent.contactSurprise + 0.008*agent.boredom;
    const curAngErr = wrapAngle(world.theta - world.gtheta);
    const curPosErrX = world.tx - world.gx;
    const curPosErrY = world.ty - world.gy;

    // Pre-filter trusted skills for fast backward-chaining lookahead scoring
    const slotId = getActiveSlotId(agent);
    let lookSkills = null;
    if (agent.enableSkills && agent.skills.length > 0 && agent.ltmCount >= 4 && world.iou < 0.66) {
      lookSkills = [];
      for (let k = 0; k < agent.skills.length; k++) {
        const sk = agent.skills[k];
        if (sk.pheromone < 0.42 || sk.expectedCostDrop < 0.05) continue;
        if ((agent.skillCooldowns[sk.id] || 0) > world.time) continue;
        const conf = getSkillRegimeConf(sk, slotId);
        if (conf < 0.48) continue;
        lookSkills.push({ sk, conf });
      }
      if (lookSkills.length === 0) lookSkills = null;
    }

    let bestScore = Infinity, bestPredCost = Infinity, bestIdx = -1, bestAngle = 0, bestStrength = strengths[0], bestSim = null;
    let bestLookId = -1;
    for (let i = 0; i < affs.length; i++) {
      const a = affs[i];
      const swx = world.tx + ct*a.sx - st*a.sy, swy = world.ty + st*a.sx + ct*a.sy;
      if (Math.abs(swx) > ARENA_X-R_PUSH-0.02 || Math.abs(swy) > ARENA_Y-R_PUSH-0.02) continue;
      const arcDist = Math.abs(wrapAngle(Math.atan2(a.sy, a.sx) - pAng));
      const ltmBonus = a.strength >= 0.65 ? -0.006 : 0;
      for (let ai = 0; ai < angles.length; ai++) {
        for (let si = 0; si < strengths.length; si++) {
          const sim = simulateAffordancePush(world, model, a, angles[ai], strengths[si], horizonSteps);
          const predCost = computePoseCost(sim.tx, sim.ty, sim.th, world.gx, world.gy, world.gtheta);
          let wallCost = 0;
          const ox = Math.abs(sim.tx)-(OBJ_LIM_X-0.06), oy = Math.abs(sim.ty)-(OBJ_LIM_Y-0.06);
          if (ox > 0) wallCost += 1.6*ox*ox + 0.25*ox;
          if (oy > 0) wallCost += 1.6*oy*oy + 0.25*oy;

          let overPen = 0;
          if (agent.enableFocus && agent.focus > 0.15 && inFineRange) {
            const pAngErr = wrapAngle(sim.th - world.gtheta);
            if (curAngErr * pAngErr < 0 && Math.abs(pAngErr) > 0.025) {
              overPen += 0.020 * agent.focus * Math.abs(pAngErr);
            }
            const pDot = (sim.tx - world.gx) * curPosErrX + (sim.ty - world.gy) * curPosErrY;
            if (pDot < -0.0004) {
              overPen += 0.012 * agent.focus;
            }
          }

          // Demo 08 Backward-Chaining Lookahead: reward pushes that drop the T into a trusted skill's entry basin!
          let skillBonus = 0, hitLookId = -1;
          if (lookSkills) {
            const simRel = computeRelGoal(sim.tx, sim.ty, sim.th, world.gx, world.gy, world.gtheta);
            for (let k = 0; k < lookSkills.length; k++) {
              const { sk, conf } = lookSkills[k];
              const d = relPoseDist(simRel, sk.entryRel);
              if (d < sk.entryRadius * 0.92) {
                const b = -Math.min(0.048, 0.20 * sk.pheromone * conf * sk.expectedCostDrop * (1 - d / sk.entryRadius));
                if (b < skillBonus) { skillBonus = b; hitLookId = sk.id; }
              }
            }
          }

          const infoBonus = infoWeight > 1e-4 ? -infoWeight*Math.min(2.5, Math.sqrt(quadForm3(model.PG, sim.fx*0.2, sim.fy*0.2, sim.tau0*0.5))) : 0;
          const sc = predCost + wallCost + overPen + skillBonus + 0.008*arcDist + (i===agent.chosenAffIdx?-0.007:0) + ltmBonus + infoBonus + (agent.boredom>0.22?0.028*agent.boredom*a.recentVisits:0);
          if (sc < bestScore) { bestScore = sc; bestPredCost = predCost; bestIdx = i; bestAngle = angles[ai]; bestStrength = strengths[si]; bestSim = sim; bestLookId = hitLookId; }
        }
      }
    }

    // Demo 08 Unified Competition: let matching multi-step procedural skills compete via O(14) mental rollout!
    if (agent.enableSkills && bestIdx >= 0 &&
        tryCompeteProceduralSkills(agent, world, curCost, pAng, bestIdx, bestAngle, bestStrength, bestSim, inFineRange, strengths, angles, horizonSteps)) {
      return;
    }

    if (agent.enableFocus && agent.focus > 0.20 && bestIdx >= 0 && world.iou >= 0.65) {
      const coast = simulateAffordancePush(world, model, affs[bestIdx], 0, 0.0, 4);
      const coastIoU = computeTIoU(coast.tx, coast.ty, coast.th, world.gx, world.gy, world.gtheta);
      if (coastIoU >= GOAL_IOU_THRESH) {
        agent.behaviorMode = 'skill';
        agent.chosenStrength = 0;
        agent.modeText = 'Focused: letting T glide cleanly into target (' + Math.round(world.iou * 100) + '%)';
        return;
      }
    }

    const cantImprove = bestIdx === -1 || (world.iou < 0.35 && bestPredCost > curCost * 0.992 && affs.length < 10);
    const boredForNewSpot = agent.boredom > 0.70 && affs.length < 10 && world.iou < 0.35;
    if (cantImprove || boredForNewSpot) {
      startCuriousPoke(agent, world);
      agent.bestPoseCostWindow = curCost; agent.progressTimer = 0;
      agent.modeText = cantImprove ? 'No known push spot helps here — poking new side to discover skill!' : 'Boredom! Exploring new side of T-block to expand skills';
      return;
    }
    if (agent.boredom > 0.72 && affs.length >= 8) {
      let bestAlt = bestIdx, bestAltScore = -Infinity;
      for (let i = 0; i < affs.length; i++) {
        const a = affs[i], swx = world.tx+ct*a.sx-st*a.sy, swy = world.ty+st*a.sx+ct*a.sy;
        if (Math.abs(swx) > ARENA_X-R_PUSH-0.02 || Math.abs(swy) > ARENA_Y-R_PUSH-0.02) continue;
        const sc = -a.recentVisits*1.5 + (i===agent.chosenAffIdx?-2:0) + a.strength*0.5;
        if (sc > bestAltScore) { bestAltScore = sc; bestAlt = i; }
      }
      bestIdx = bestAlt; bestStrength = closeFine ? 1.8 : 3.6;
      agent.boredom = 0.22; agent.bestPoseCostWindow = curCost; agent.progressTimer = 0;
      affs[bestIdx].recentVisits += 1.2;
    }

    agent.behaviorMode = 'skill'; agent.chosenAffIdx = bestIdx; agent.chosenAngle = bestAngle;
    agent.chosenStrength = bestStrength; agent.predictedEndPose = bestSim;
    agent.lastLookaheadSkillId = bestLookId;
    const chosen = affs[bestIdx];
    if (world.inContact) chosen.recentVisits += 0.08;
    const tier = chosen.strength >= 0.65 ? 'LTM' : 'STM';
    if (agent.reconsolidating) agent.modeText = 'Reconsolidation: thawing stale physics on ' + tier + ' #' + chosen.id;
    else if (agent.effSurprise > 0.38) agent.modeText = 'Motor surprise! Probing effector response';
    else if (agent.contactSurprise > 0.35) agent.modeText = 'Physics surprise! Testing ' + tier + ' #' + chosen.id + ' to learn pivot';
    else if (agent.enableFocus && agent.boredomInhibitingFocus) agent.modeText = 'Boredom releasing Focus: pressing firmer on ' + tier + ' #' + chosen.id;
    else if (agent.enableFocus && agent.focus > 0.22 && inFineRange) agent.modeText = 'FOCUSED (' + Math.round(agent.focus*100) + '%): soft-touch micro-nudge on ' + tier + ' #' + chosen.id;
    else if (agent.enableSkills && bestLookId >= 0) agent.modeText = 'Setup move on ' + tier + ' #' + chosen.id + ' → aiming for skill S' + bestLookId;
    else agent.modeText = 'Using ' + tier + ' #' + chosen.id + ' (' + describeModel(model).summary + ')';
  }

  // ==================== Motor Execution ====================
  function computeAction(agent, world) {
    agent.planCounter++;
    if (agent.pokeTimer > 0) agent.pokeTimer = Math.max(0, agent.pokeTimer - DT);

    if (agent.planCounter % 5 === 1 || agent.predictedEndPose == null) {
      planBehavior(agent, world);
    }

    const ct = Math.cos(world.theta), st = Math.sin(world.theta);
    const plx = ct*(world.px-world.tx)+st*(world.py-world.ty), ply = -st*(world.px-world.tx)+ct*(world.py-world.ty);
    const model = agent.blendedModel;
    let goalLocX = plx, goalLocY = ply, maxSpd = 1.4, pushingNow = false;

    if (agent.behaviorMode === 'coach' && agent.coachActive) {
      const sp = COACH_SPOTS[agent.coachSpotIdx];
      const sx = sp.rx + sp.nx*(R_PUSH+0.075), sy = sp.ry + sp.ny*(R_PUSH+0.075);
      const dNorm = (plx-sp.rx)*sp.nx + (ply-sp.ry)*sp.ny;
      const dTang = Math.abs((plx-sp.rx)*(-sp.ny) + (ply-sp.ry)*sp.nx);
      const ready = dNorm > R_PUSH-0.06 && dNorm < R_PUSH+0.14 && dTang < 0.125;
      if (agent.chosenStrength <= 0.01) { goalLocX = sx; goalLocY = sy; maxSpd = 0.5; }
      else if (ready) {
        const penTarget = clamp(agent.chosenStrength / K_CONTACT, 0.008, 0.048);
        goalLocX = sp.rx + sp.nx*(R_PUSH-penTarget); goalLocY = sp.ry + sp.ny*(R_PUSH-penTarget);
        maxSpd = clamp(0.20 + 0.16*agent.chosenStrength, 0.20, 1.25); pushingNow = true;
      } else {
        const curAng = Math.atan2(ply, plx), targAng = Math.atan2(sy, sx);
        let dAng = wrapAngle(targAng - curAng);
        if (Math.abs(dAng) > 0.52) {
          const orbitR = 0.54, testAng = curAng + Math.sign(dAng||1)*0.55;
          const twx = world.tx + ct*(Math.cos(testAng)*orbitR) - st*(Math.sin(testAng)*orbitR);
          const twy = world.ty + st*(Math.cos(testAng)*orbitR) + ct*(Math.sin(testAng)*orbitR);
          if (Math.abs(twx) > ARENA_X-R_PUSH-0.03 || Math.abs(twy) > ARENA_Y-R_PUSH-0.03) dAng = dAng > 0 ? dAng-2*Math.PI : dAng+2*Math.PI;
          const stepAng = curAng + clamp(dAng, -0.60, 0.60);
          goalLocX = Math.cos(stepAng)*orbitR; goalLocY = Math.sin(stepAng)*orbitR; maxSpd = 1.65;
        } else { goalLocX = sx; goalLocY = sy; maxSpd = 1.55; }
      }
      agent.plannedPath = [[goalLocX, goalLocY]];
    } else if (agent.behaviorMode === 'poke') {
      const ca = Math.cos(agent.pokeAngle), sa = Math.sin(agent.pokeAngle), tx = -sa, ty = ca;
      const outerX = ca*0.54 + tx*agent.pokeOffset, outerY = sa*0.54 + ty*agent.pokeOffset;
      const innerX = tx*agent.pokeOffset, innerY = ty*agent.pokeOffset;
      if (agent.pokePhase === 'outer') {
        if (agent.planCounter % 5 === 1 || agent.plannedPath.length === 0) agent.plannedPath = planPathOnLearnedGrid(agent, world, plx, ply, outerX, outerY);
        const wp = agent.plannedPath[Math.min(1, agent.plannedPath.length - 1)] || [outerX, outerY];
        goalLocX = wp[0]; goalLocY = wp[1]; maxSpd = 1.55;
        if (Math.hypot(plx-outerX, ply-outerY) < 0.13) agent.pokePhase = 'inward';
      } else {
        goalLocX = innerX; goalLocY = innerY; maxSpd = 0.95; pushingNow = true; agent.plannedPath = [[innerX, innerY]];
        if (world.inContact && Math.hypot(world.contactFx, world.contactFy) > 0.8) agent.pokeTimer = Math.min(agent.pokeTimer, 0.25);
        if (!world.inContact && Math.hypot(plx-innerX, ply-innerY) < 0.10) agent.pokeTimer = 0;
      }
    } else if (agent.chosenAffIdx >= 0 && agent.chosenAffIdx < agent.affordances.length && agent.chosenStrength > 0.01) {
      const aff = agent.affordances[agent.chosenAffIdx], tangX = -aff.ny, tangY = aff.nx;
      const dNorm = (plx-aff.rx)*aff.nx + (ply-aff.ry)*aff.ny;
      const dTang = Math.abs((plx-aff.rx)*tangX + (ply-aff.ry)*tangY);
      const readyToPush = dNorm > R_PUSH-0.075 && dNorm < R_PUSH+0.14 && dTang < 0.135;

      if (readyToPush) {
        const pushAng = Math.atan2(-aff.ny, -aff.nx) + agent.chosenAngle;
        const tangComp = Math.cos(pushAng)*tangX + Math.sin(pushAng)*tangY;
        const fFocus = agent.enableFocus ? agent.focus : 0;
        const isFineTouch = agent.enableFocus && fFocus > 0.12 && agent.chosenStrength < 1.35;

        const minPen = isFineTouch ? clamp(0.006 - 0.004 * fFocus, 0.002, 0.006) : 0.006;
        const basePen = clamp(agent.chosenStrength / K_CONTACT, minPen, 0.052);
        const extraReach = isFineTouch ? (0.010 - 0.005 * fFocus) : 0.012;
        const penTarget = world.inContact ? basePen : clamp(basePen + extraReach, minPen + 0.004, 0.050);

        goalLocX = aff.rx + aff.nx*(R_PUSH-penTarget) + tangX*tangComp*0.03;
        goalLocY = aff.ry + aff.ny*(R_PUSH-penTarget) + tangY*tangComp*0.03;

        if (isFineTouch && world.inContact) {
          const fActual = Math.hypot(world.contactFx, world.contactFy);
          const fExcess = fActual - agent.chosenStrength;
          if (fExcess > 0.12) {
            const yieldDist = clamp(fExcess / K_CONTACT, 0, 0.024);
            goalLocX = plx + aff.nx * yieldDist + tangX * tangComp * 0.015;
            goalLocY = ply + aff.ny * yieldDist + tangY * tangComp * 0.015;
          }
        }

        const rawPushSpd = clamp(0.18 + 0.16*agent.chosenStrength, 0.18, 1.35);
        if (isFineTouch) {
          const gap = Math.max(0, dNorm - R_PUSH);
          const touchSpd = 0.24 - 0.13 * fFocus;
          const rampSpd = touchSpd + gap * 5.0;
          maxSpd = !world.inContact ? Math.min(Math.max(rawPushSpd, 0.45), rampSpd) : Math.min(rawPushSpd, touchSpd * 1.45);
        } else {
          maxSpd = rawPushSpd;
        }
        pushingNow = true;
        agent.plannedPath = [[goalLocX, goalLocY]];
      } else {
        if (agent.planCounter % 5 === 1 || agent.plannedPath.length === 0) agent.plannedPath = planPathOnLearnedGrid(agent, world, plx, ply, aff.sx, aff.sy);
        const wp = agent.plannedPath[Math.min(1, agent.plannedPath.length - 1)] || [aff.sx, aff.sy];
        goalLocX = wp[0]; goalLocY = wp[1]; maxSpd = 1.65;
      }
    } else {
      agent.plannedPath = [];
      if (agent.enableFocus && world.inContact && agent.chosenAffIdx >= 0 && agent.chosenAffIdx < agent.affordances.length) {
        const aff = agent.affordances[agent.chosenAffIdx];
        const pullWx = ct * aff.nx - st * aff.ny;
        const pullWy = st * aff.nx + ct * aff.ny;
        return {
          ux: clamp(-world.pvx * 2.0 + pullWx * 2.5, -U_MAX, U_MAX),
          uy: clamp(-world.pvy * 2.0 + pullWy * 2.5, -U_MAX, U_MAX),
        };
      }
      return { ux: clamp(-world.pvx*1.2, -U_MAX, U_MAX), uy: clamp(-world.pvy*1.2, -U_MAX, U_MAX) };
    }

    const gwx = world.tx + ct*goalLocX - st*goalLocY, gwy = world.ty + st*goalLocX + ct*goalLocY;
    const surfVwx = world.tvx - world.omega*(st*goalLocX + ct*goalLocY);
    const surfVwy = world.tvy + world.omega*(ct*goalLocX - st*goalLocY);
    const ex = gwx - world.px, ey = gwy - world.py, ed = Math.hypot(ex, ey);
    const desSpd = (!pushingNow && agent.plannedPath.length > 2) ? maxSpd : Math.min(maxSpd, ed*(pushingNow?12:8.5));
    const vDesX = (ed > 1e-4 ? (ex/ed)*desSpd : 0) + (pushingNow ? surfVwx*0.90 : 0);
    const vDesY = (ed > 1e-4 ? (ey/ed)*desSpd : 0) + (pushingNow ? surfVwy*0.90 : 0);
    const axDes = (vDesX - world.pvx)*10.5 + MU_PUSH*world.pvx;
    const ayDes = (vDesY - world.pvy)*10.5 + MU_PUSH*world.pvy;

    const b00 = model.Bx[0], b01 = model.Bx[1], b10 = model.By[0], b11 = model.By[1], reg = 0.08;
    const h00 = b00*b00+b10*b10+reg, h01 = b00*b01+b10*b11, h11 = b01*b01+b11*b11+reg;
    const det = h00*h11 - h01*h01;
    let ux = (h11*(b00*axDes+b10*ayDes) - h01*(b01*axDes+b11*ayDes)) / det;
    let uy = (-h01*(b00*axDes+b10*ayDes) + h00*(b01*axDes+b11*ayDes)) / det;

    if (agent.effSurprise > 0.30 && !world.inContact) {
      agent.probePhase += 0.45;
      ux += Math.cos(agent.probePhase)*4.2*agent.effSurprise;
      uy += Math.sin(agent.probePhase*1.47)*4.2*agent.effSurprise;
    }
    const uMag = Math.hypot(ux, uy);
    if (uMag > U_MAX) { ux = (ux/uMag)*U_MAX; uy = (uy/uMag)*U_MAX; }
    return { ux, uy };
  }

  function stepEpisode(world, agent, dt) {
    const act = computeAction(agent, world);
    const obs = stepWorld(world, act.ux, act.uy, dt || DT);
    learnAgent(agent, world, obs);
    return obs;
  }

  return {
    DT, ARENA_X, ARENA_Y, OBJ_LIM_X, OBJ_LIM_Y, R_PUSH,
    T_BOXES, T_KEYPOINTS, GRID_N, GRID_HALF, GRID_CELL, GOAL_IOU_THRESH, REGIMES,
    clamp, wrapAngle, computeTIoU, computePoseCost, computeRelGoal, relPoseDist,
    computeTrueG, describeModel, describePatchZone, getSkillRegimeConf, getActiveSlotId,
    cellToLoc, locToCell, createWorld, resetPoseAndGoal, spawnGoal, setRegime,
    triggerGust, stepWorld, createAgent, computeAction, learnAgent, stepEpisode,
  };
});
