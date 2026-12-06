/**
 * Demo 06: 2D Push-T — Emergent Skill Acquisition (Zero Hardcoded Patches, Zero Hardcoded Orbit!)
 *
 * The robot starts as a TRUE behavioral blank slate:
 *  - NO hardcoded CONTACT_PATCHES (discovers pushable spots from scratch via touch!)
 *  - NO hardcoded T_BOXES / segmentHitsTLocal / orbitR (maps the T-block's solid boundary
 *    purely from bump collisions into a local 19x19 learned occupancy grid, and plans
 *    detours via Dijkstra on its OWN learned grid!)
 *  - NO hardcoded physics (learns 2x2 effector B, damping, and 3x3 SE(2) mobility tensor G
 *    online with Soft-MOSAIC specialist memory + True Boredom + Reconsolidation!)
 *
 * Skill Accumulation (STM -> LTM):
 *  - Every contact that moves the T creates or refines a discovered Contact Affordance in STM.
 *  - Unused noisy grazing bumps decay out of STM; helpful affordances that reduce pose error
 *    are reinforced until they consolidate permanently into LTM.
 *
 * Optional Toggleable Coach:
 *  - When Coach is ON, an external tutor physically guides the robot around the T onto helpful
 *    faces; the robot learns ONLY from its own experienced bumps/motion (no brain injection).
 *  - When Coach turns OFF, the robot retains everything it internalized in its bumpGrid,
 *    LTM affordance shelf, and SE(2) dynamics memory, and continues solving Push-T solo.
 */

(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.PushTEmergentSim = factory();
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

  // Pose-error evaluation keypoints (part of the task specification / ArUco target metric)
  const T_KEYPOINTS = [
    { x: -0.24, y: 0.120 },
    { x:  0.24, y: 0.120 },
    { x:  0.00, y: -0.30 },
  ];

  // Raster points for exact IoU goal evaluation (world-side metric)
  const T_IOU_POINTS = [];
  (function buildIoUPoints() {
    for (let ix = 0; ix < 10; ix++) {
      const x = -0.28 + (ix + 0.5) * (0.56 / 10);
      for (let iy = 0; iy < 3; iy++) {
        const y = 0.035 + (iy + 0.5) * (0.17 / 3);
        T_IOU_POINTS.push({ x, y });
      }
    }
    for (let ix = 0; ix < 3; ix++) {
      const x = -0.085 + (ix + 0.5) * (0.17 / 3);
      for (let iy = 0; iy < 7; iy++) {
        const y = -0.355 + (iy + 0.5) * (0.39 / 7);
        T_IOU_POINTS.push({ x, y });
      }
    }
  })();

  // External Coach's reference spots (ONLY used by the external Coach when Coach is ON!)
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

  // Agent's learned T-local occupancy grid parameters
  const GRID_N = 19;
  const GRID_HALF = 0.66; // covers [-0.66, +0.66] in T local frame
  const GRID_CELL = (2 * GRID_HALF) / GRID_N; // ~0.0695 m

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

  function scaleMat2(m, s) {
    return [m[0] * s, m[1] * s, m[2] * s, m[3] * s];
  }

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
      const lx2 = c2 * wx + s2 * wy;
      const ly2 = -s2 * wx + c2 * wy;
      if (pointInTLocal(lx2, ly2)) hits++;
    }
    return hits / (2 * n - hits);
  }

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
      const dx = wx - gx_i, dy = wy - gy_i;
      sumSq += dx * dx + dy * dy;
    }
    const dth = wrapAngle(th - gth);
    return sumSq / 3 + 0.085 * dth * dth;
  }

  function computeTrueG(regime) {
    const M = regime.M_lin;
    const mw = regime.m_w;
    const cx = regime.pivot[0], cy = regime.pivot[1];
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
      desc: 'Skewed +56° casters, low ice friction, and right-wing weight.',
      B: [1, 0, 0, 1], M_lin: scaleMat2(rot2Mat(56), 1.15), m_w: 18.0, pivot: [0.14, 0.08], mu_lin: 2.3, mu_w: 2.7,
    },
    {
      id: 'reversed_heavy', name: 'Reversed Controls + Sticky Spin', shortName: 'Reversed + Heavy', color: '#ec4899',
      desc: 'Pusher motors inverted & rotated 25° + heavy off-center spin.',
      B: scaleMat2(rot2Mat(25), -1.0), M_lin: [0.85, 0, 0, 0.85], m_w: 11.5, pivot: [-0.11, 0.12], mu_lin: 5.0, mu_w: 5.2,
    },
  ];

  // ==================== World Physics (Ground Truth Reality) ====================
  function closestPointBox(px, py, box) {
    const dx = px - box.cx, dy = py - box.cy;
    const cx = clamp(dx, -box.hx, box.hx);
    const cy = clamp(dy, -box.hy, box.hy);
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
    } else {
      const s = dy >= 0 ? 1 : -1;
      return { qx: px, qy: box.cy + s * box.hy, nx: 0, ny: s, dist: -penY, inside: true };
    }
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
        const surfVx = tvLx - world.omega * c.qy;
        const surfVy = tvLy + world.omega * c.qx;
        const rvx = pvLx - surfVx, rvy = pvLy - surfVy;
        const vApp = -(rvx * c.nx + rvy * c.ny);
        const fn = Math.max(0, K_CONTACT * pen + C_CONTACT * Math.max(-0.5, vApp));
        const txDir = -c.ny, tyDir = c.nx;
        const vt = rvx * txDir + rvy * tyDir;
        const ft = clamp(vt * 8.0, -MU_SLIDE * fn, MU_SLIDE * fn);
        const fx = -c.nx * fn + txDir * ft;
        const fy = -c.ny * fn + tyDir * ft;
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

    if (Math.floor(world.time * 20) !== Math.floor((world.time - dt) * 20)) {
      world.pusherTrail.push([world.px, world.py]);
      world.tTrail.push([world.tx, world.ty]);
      if (world.pusherTrail.length > 55) world.pusherTrail.shift();
      if (world.tTrail.length > 55) world.tTrail.shift();
    }

    // Notice what sensor data is returned to the agent:
    // Pusher local pos (plx, ply), bumper contact force (fxLoc, fyLoc), observed accelerations — NO T_BOXES!
    return {
      ux, uy, prevPvx, prevPvy, prevTvLocX: tvLx, prevTvLocY: tvLy, prevOmega, prevTheta,
      plx, ply,
      obsPax, obsPay, obsTaLocX, obsTaLocY, obsAlpha,
      inContact, fxLoc: totalFxLoc, fyLoc: totalFyLoc, tau0: totalTau0,
      hitWall, pusherWall, scored,
    };
  }

  // ==================== Learned Occupancy Grid + Dijkstra Pathing (ZERO Hardcoded Orbit!) ====================
  function locToCell(lx, ly) {
    const gx = clamp(Math.floor((lx + GRID_HALF) / GRID_CELL), 0, GRID_N - 1);
    const gy = clamp(Math.floor((ly + GRID_HALF) / GRID_CELL), 0, GRID_N - 1);
    return { gx, gy, idx: gy * GRID_N + gx };
  }

  function cellToLoc(gx, gy) {
    return {
      lx: -GRID_HALF + (gx + 0.5) * GRID_CELL,
      ly: -GRID_HALF + (gy + 0.5) * GRID_CELL,
    };
  }

  // Update agent's mental obstacle map purely from tactile bumps & free-space traversal
  function updateLearnedBumpGrid(agent, obs) {
    const grid = agent.bumpGrid;
    const plx = obs.plx, ply = obs.ply;

    if (obs.inContact) {
      const fMag = Math.hypot(obs.fxLoc, obs.fyLoc);
      if (fMag > 0.4) {
        // Direction from robot toward the solid surface it just hit
        const dirX = obs.fxLoc / fMag;
        const dirY = obs.fyLoc / fMag;
        // Surface contact point + solid body thickness inferred behind the touched face (pure touch, NO T_BOXES!)
        const hitX = plx + dirX * R_PUSH;
        const hitY = ply + dirY * R_PUSH;
        const midX = plx + dirX * (R_PUSH + 0.065);
        const midY = ply + dirY * (R_PUSH + 0.065);
        const deepX = plx + dirX * (R_PUSH + 0.125);
        const deepY = ply + dirY * (R_PUSH + 0.125);

        const pts = [
          [hitX, hitY, 0.50],
          [midX, midY, 0.42],
          [deepX, deepY, 0.30],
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
      // Moving through free space without contact -> gently mark current cell as clear!
      const c = locToCell(plx, ply);
      grid[c.idx] = Math.max(0, grid[c.idx] - 0.03);
    }
  }

  // Fast 8-connected Dijkstra on the 19x19 learned bumpGrid (runs in ~0.04 ms!)
  // Returns an array of local waypoints [[lx, ly], ...] from start to goal avoiding learned solid cells
  const _dist = new Float32Array(GRID_N * GRID_N);
  const _prev = new Int16Array(GRID_N * GRID_N);
  const _vis = new Uint8Array(GRID_N * GRID_N);
  const _infCost = new Float32Array(GRID_N * GRID_N);

  function planPathOnLearnedGrid(agent, world, startLx, startLy, goalLx, goalLy) {
    const N = GRID_N;
    const total = N * N;
    const grid = agent.bumpGrid;

    const sc = locToCell(startLx, startLy);
    const gc = locToCell(goalLx, goalLy);
    if (sc.idx === gc.idx) return [[goalLx, goalLy]];

    // Precompute 2-cell (~14cm > R_PUSH=10.5cm) clearance inflation around learned solid cells!
    const ct = Math.cos(world.theta), st = Math.sin(world.theta);
    for (let gy = 0; gy < N; gy++) {
      for (let gx = 0; gx < N; gx++) {
        const idx = gy * N + gx;
        let maxVal = grid[idx];
        for (let dy = -2; dy <= 2; dy++) {
          const ny = gy + dy;
          if (ny < 0 || ny >= N) continue;
          for (let dx = -2; dx <= 2; dx++) {
            const nx = gx + dx;
            if (nx < 0 || nx >= N) continue;
            const d2 = dx * dx + dy * dy;
            if (d2 > 5) continue;
            const w = d2 === 0 ? 1.0 : d2 <= 2 ? 0.92 : 0.72;
            const v = grid[ny * N + nx] * w;
            if (v > maxVal) maxVal = v;
          }
        }
        const loc = cellToLoc(gx, gy);
        const wx = world.tx + ct * loc.lx - st * loc.ly;
        const wy = world.ty + st * loc.lx + ct * loc.ly;
        let wallPen = 0;
        if (Math.abs(wx) > ARENA_X - R_PUSH - 0.02 || Math.abs(wy) > ARENA_Y - R_PUSH - 0.02) {
          wallPen = 48.0;
        }
        _infCost[idx] = maxVal * 58.0 + wallPen;
        _dist[idx] = 1e9;
        _prev[idx] = -1;
        _vis[idx] = 0;
      }
    }
    // Always allow leaving start cell & entering goal staging cell
    _infCost[sc.idx] *= 0.15;
    _infCost[gc.idx] *= 0.15;

    _dist[sc.idx] = 0;

    // Simple O(V^2) Dijkstra for V=361 is tiny & zero-allocation (~0.04ms)
    const dirs = [
      [1, 0, 1.0], [-1, 0, 1.0], [0, 1, 1.0], [0, -1, 1.0],
      [1, 1, 1.414], [1, -1, 1.414], [-1, 1, 1.414], [-1, -1, 1.414],
    ];

    for (let iter = 0; iter < total; iter++) {
      let u = -1, bestD = 1e8;
      for (let i = 0; i < total; i++) {
        if (!_vis[i] && _dist[i] < bestD) {
          bestD = _dist[i];
          u = i;
        }
      }
      if (u === -1 || u === gc.idx) break;
      _vis[u] = 1;

      const ux = u % N;
      const uy = (u - ux) / N;
      for (let d = 0; d < 8; d++) {
        const vx = ux + dirs[d][0];
        const vy = uy + dirs[d][1];
        if (vx < 0 || vx >= N || vy < 0 || vy >= N) continue;
        const v = vy * N + vx;
        if (_vis[v]) continue;
        const nd = bestD + dirs[d][2] * (1.0 + _infCost[v]);
        if (nd < _dist[v]) {
          _dist[v] = nd;
          _prev[v] = u;
        }
      }
    }

    // Reconstruct path
    const rev = [];
    let cur = gc.idx;
    let guard = 0;
    while (cur !== -1 && cur !== sc.idx && guard++ < 80) {
      const cx = cur % N;
      const cy = (cur - cx) / N;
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
    const pred = w[0] * x0 + w[1] * x1;
    const rawErr = y - pred;
    const effErr = Math.abs(rawErr) > huberDelta ? (rawErr > 0 ? huberDelta : -huberDelta) : rawErr;
    const Px0 = P[0] * x0 + P[1] * x1;
    const Px1 = P[2] * x0 + P[3] * x1;
    const denom = lambda + x0 * Px0 + x1 * Px1;
    const k0 = Px0 / denom, k1 = Px1 / denom;
    w[0] += lrScale * k0 * effErr;
    w[1] += lrScale * k1 * effErr;
    const invL = 1.0 / (1.0 - lrScale * (1.0 - lambda));
    P[0] = clamp((P[0] - lrScale * k0 * Px0) * invL, 1e-4, 25.0);
    P[1] = clamp((P[1] - lrScale * k0 * Px1) * invL, -15.0, 15.0);
    P[2] = clamp((P[2] - lrScale * k1 * Px0) * invL, -15.0, 15.0);
    P[3] = clamp((P[3] - lrScale * k1 * Px1) * invL, 1e-4, 25.0);
    return rawErr;
  }

  function rlsUpdate3(w, P, x0, x1, x2, y, lambda, huberDelta, lrScale) {
    const pred = w[0] * x0 + w[1] * x1 + w[2] * x2;
    const rawErr = y - pred;
    const effErr = Math.abs(rawErr) > huberDelta ? (rawErr > 0 ? huberDelta : -huberDelta) : rawErr;
    const Px0 = P[0] * x0 + P[1] * x1 + P[2] * x2;
    const Px1 = P[3] * x0 + P[4] * x1 + P[5] * x2;
    const Px2 = P[6] * x0 + P[7] * x1 + P[8] * x2;
    const denom = lambda + x0 * Px0 + x1 * Px1 + x2 * Px2;
    const k0 = Px0 / denom, k1 = Px1 / denom, k2 = Px2 / denom;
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

  // ==================== Dynamics Memory Slots ====================
  function createSlot(id, createdAt) {
    return {
      id, createdAt: createdAt || 0,
      Bx: [1.0, 0.0], By: [0.0, 1.0], PB: [1.5, 0, 0, 1.5],
      muX: 4.8, muY: 4.8, muW: 4.8, dXw: 0.0, dYw: 0.0,
      Gx: [1.0, 0.0, 0.0], Gy: [0.0, 1.0, 0.0], Gw: [0.0, 0.0, 18.0],
      PG: [2.5, 0, 0, 0, 2.5, 0, 0, 0, 18.0],
      effObs: 0, contactObs: 0, freeObs: 0,
      maturity: 0, resp: 1.0,
      errSmooth: 0.3, effErrSmooth: 0.2, contactErrSmooth: 0.3,
      reconsolidationCount: 0,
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
    let d = 0;
    d += Math.hypot(a.Bx[0] - b.Bx[0], a.Bx[1] - b.Bx[1], a.By[0] - b.By[0], a.By[1] - b.By[1]) * 1.4;
    d += Math.hypot(a.Gx[0] - b.Gx[0], a.Gx[1] - b.Gx[1], a.Gy[0] - b.Gy[0], a.Gy[1] - b.Gy[1]) * 1.2;
    d += Math.hypot(a.Gw[0] - b.Gw[0], a.Gw[1] - b.Gw[1]) * 0.22;
    d += Math.abs(a.Gw[2] - b.Gw[2]) * 0.06;
    d += Math.abs(a.muX - b.muX) * 0.15;
    return d;
  }

  function predictSlotErrors(slot, obs) {
    let errEff = null;
    if (!obs.inContact && !obs.pusherWall) {
      const pAx = slot.Bx[0] * obs.ux + slot.Bx[1] * obs.uy - MU_PUSH * obs.prevPvx;
      const pAy = slot.By[0] * obs.ux + slot.By[1] * obs.uy - MU_PUSH * obs.prevPvy;
      errEff = Math.hypot(obs.obsPax - pAx, obs.obsPay - pAy);
    }
    let errFree = null, errContact = null;
    if (!obs.hitWall) {
      const freeAx = -slot.muX * obs.prevTvLocX + slot.dXw * obs.prevOmega;
      const freeAy = -slot.muY * obs.prevTvLocY + slot.dYw * obs.prevOmega;
      const freeAl = -slot.muW * obs.prevOmega;
      if (obs.inContact && Math.hypot(obs.fxLoc, obs.fyLoc) > 0.35) {
        const fx = obs.fxLoc, fy = obs.fyLoc, t0 = obs.tau0;
        const pAx = freeAx + slot.Gx[0] * fx + slot.Gx[1] * fy + slot.Gx[2] * t0;
        const pAy = freeAy + slot.Gy[0] * fx + slot.Gy[1] * fy + slot.Gy[2] * t0;
        const pAl = freeAl + slot.Gw[0] * fx + slot.Gw[1] * fy + slot.Gw[2] * t0;
        const ex = obs.obsTaLocX - pAx, ey = obs.obsTaLocY - pAy, ew = (obs.obsAlpha - pAl) * 0.26;
        errContact = Math.sqrt(ex * ex + ey * ey + ew * ew);
      } else if (!obs.inContact) {
        const spd = Math.hypot(obs.prevTvLocX, obs.prevTvLocY) + 0.25 * Math.abs(obs.prevOmega);
        if (spd > 0.08) {
          const ex = obs.obsTaLocX - freeAx, ey = obs.obsTaLocY - freeAy, ew = (obs.obsAlpha - freeAl) * 0.26;
          errFree = Math.sqrt(ex * ex + ey * ey + ew * ew);
        }
      }
    }
    return { errEff, errFree, errContact };
  }

  function updateSlot(slot, obs, weight, reconsolidating) {
    if (weight < 0.02) return;
    const plasticity = reconsolidating
      ? Math.max(0.68, 1.0 - 0.30 * slot.maturity)
      : Math.max(0.015, 1.0 - 0.985 * slot.maturity);
    const lr = weight * plasticity;
    const lambdaEff = 0.955 + 0.043 * slot.maturity;
    const lambdaCon = 0.945 + 0.053 * slot.maturity;

    if (!obs.inContact && !obs.pusherWall && Math.hypot(obs.ux, obs.uy) > 0.6) {
      const tx = obs.obsPax + MU_PUSH * obs.prevPvx;
      const ty = obs.obsPay + MU_PUSH * obs.prevPvy;
      const PBcopy = slot.PB.slice();
      rlsUpdate2(slot.Bx, slot.PB, obs.ux, obs.uy, tx, lambdaEff, 4.5, lr);
      rlsUpdate2(slot.By, PBcopy, obs.ux, obs.uy, ty, lambdaEff, 4.5, lr);
      slot.Bx[0] = clamp(slot.Bx[0], -2.2, 2.2); slot.Bx[1] = clamp(slot.Bx[1], -2.2, 2.2);
      slot.By[0] = clamp(slot.By[0], -2.2, 2.2); slot.By[1] = clamp(slot.By[1], -2.2, 2.2);
      slot.effObs += weight;
    }
    if (obs.hitWall) return;

    if (!obs.inContact) {
      const vx = obs.prevTvLocX, vy = obs.prevTvLocY, om = obs.prevOmega;
      const spd = Math.hypot(vx, vy) + 0.25 * Math.abs(om);
      if (spd > 0.10) {
        const freeLr = 0.08 * lr;
        if (Math.abs(vx) > 0.08) {
          const err = clamp(obs.obsTaLocX - (-slot.muX * vx + slot.dXw * om), -4.0, 4.0);
          slot.muX = clamp(slot.muX - freeLr * err * vx / (vx * vx + 0.15), 1.4, 8.5);
          slot.dXw = clamp(slot.dXw + 0.35 * freeLr * err * om / (om * om + 0.5) - 0.005 * slot.dXw, -1.5, 1.5);
        }
        if (Math.abs(vy) > 0.08) {
          const err = clamp(obs.obsTaLocY - (-slot.muY * vy + slot.dYw * om), -4.0, 4.0);
          slot.muY = clamp(slot.muY - freeLr * err * vy / (vy * vy + 0.15), 1.4, 8.5);
          slot.dYw = clamp(slot.dYw + 0.35 * freeLr * err * om / (om * om + 0.5) - 0.005 * slot.dYw, -1.5, 1.5);
        }
        if (Math.abs(om) > 0.12) {
          const err = clamp(obs.obsAlpha - (-slot.muW * om), -8.0, 8.0);
          slot.muW = clamp(slot.muW - freeLr * err * om / (om * om + 0.25), 1.6, 8.5);
        }
        slot.freeObs += weight;
      }
      return;
    }

    const fx = obs.fxLoc, fy = obs.fyLoc, t0 = obs.tau0;
    if (Math.hypot(fx, fy) > 0.45) {
      const freeAx = -slot.muX * obs.prevTvLocX + slot.dXw * obs.prevOmega;
      const freeAy = -slot.muY * obs.prevTvLocY + slot.dYw * obs.prevOmega;
      const freeAl = -slot.muW * obs.prevOmega;
      const PGx = slot.PG, PGy = slot.PG.slice(), PGw = slot.PG.slice();
      rlsUpdate3(slot.Gx, PGx, fx, fy, t0, obs.obsTaLocX - freeAx, lambdaCon, 6.0, lr);
      rlsUpdate3(slot.Gy, PGy, fx, fy, t0, obs.obsTaLocY - freeAy, lambdaCon, 6.0, lr);
      rlsUpdate3(slot.Gw, PGw, fx, fy, t0, obs.obsAlpha - freeAl, lambdaCon, 18.0, lr);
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

  // ==================== Emergent Blank-Slate Agent ====================
  function createAgent(opts) {
    opts = opts || {};
    const rng = mulberry32(opts.seed || 777);
    const agent = {
      rng,
      maxSlots: opts.maxSlots || 6,
      slots: [createSlot(1, 0)],
      nextSlotId: 2,
      activeSlotIdx: 0,
      lastSettledSlotId: 1,

      // ---- Emergent Behavioral Memory (STARTS COMPLETELY EMPTY!) ----
      // 1. Learned T-local solid boundary map (all 0 = unknown)
      bumpGrid: new Float32Array(GRID_N * GRID_N),
      mappedSolidCells: 0,
      totalBumps: 0,

      // 2. Discovered Contact Affordances (STM -> LTM skill shelf, STARTS EMPTY!)
      affordances: [],
      nextAffId: 1,
      maxAffordances: 14,
      ltmCount: 0,

      // ---- Optional External Coach (toggleable ON/OFF!) ----
      coachActive: !!opts.coachActive,
      coachSpotIdx: 0,
      coachTargetLoc: null,
      coachPhase: 'approach', // 'approach' | 'push'

      // ---- Surprise, True Boredom & Reconsolidation ----
      surprise: 0,
      effSurprise: 0,
      contactSurprise: 0,
      boredom: 0,
      reconsolidating: false,
      reconsolidations: 0,
      spawns: 0,
      recalls: 0,

      // Progress & Poke Exploration state
      bestPoseCostWindow: Infinity,
      prevPoseCost: Infinity,
      progressTimer: 0,
      lastTtx: 0, lastTty: 0, lastTth: 0,
      lastGoalKey: '',

      // Current behavioral mode: 'poke' (curious exploration) | 'skill' (using discovered affordance) | 'coach'
      behaviorMode: 'poke',
      pokeAngle: rng() * Math.PI * 2,
      pokePhase: 'outer', // 'outer' -> 'inward'
      pokeTimer: 0,
      pokeOffset: 0, // slight lateral offset from center so pokes hit crossbar wings & stem!
      pokeHistory: [], // angles poked recently

      // Chosen discovered affordance
      chosenAffIdx: -1,
      chosenAngle: 0,
      chosenStrength: 0,
      plannedPath: [], // waypoints from Dijkstra on learned bumpGrid
      planCounter: 0,
      probePhase: 0,

      // Telemetry
      modeText: 'Blank slate: exploring around object to discover contact...',
      stageLabel: 'Stage 1: Blank Slate Discovery',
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
        Bx: s.Bx.slice(), By: s.By.slice(),
        muX: s.muX, muY: s.muY, muW: s.muW, dXw: s.dXw, dYw: s.dYw,
        Gx: s.Gx.slice(), Gy: s.Gy.slice(), Gw: s.Gw.slice(), PG: s.PG.slice(),
      };
    }
    const out = {
      Bx: [0, 0], By: [0, 0], muX: 0, muY: 0, muW: 0, dXw: 0, dYw: 0,
      Gx: [0, 0, 0], Gy: [0, 0, 0], Gw: [0, 0, 0], PG: [0, 0, 0, 0, 0, 0, 0, 0, 0],
    };
    let wSum = 0;
    for (let i = 0; i < agent.slots.length; i++) {
      const s = agent.slots[i], w = s.resp; wSum += w;
      out.Bx[0] += w * s.Bx[0]; out.Bx[1] += w * s.Bx[1];
      out.By[0] += w * s.By[0]; out.By[1] += w * s.By[1];
      out.muX += w * s.muX; out.muY += w * s.muY; out.muW += w * s.muW;
      out.dXw += w * s.dXw; out.dYw += w * s.dYw;
      for (let k = 0; k < 3; k++) { out.Gx[k] += w * s.Gx[k]; out.Gy[k] += w * s.Gy[k]; out.Gw[k] += w * s.Gw[k]; }
      for (let k = 0; k < 9; k++) out.PG[k] += w * s.PG[k];
    }
    if (wSum > 1e-6) {
      const inv = 1 / wSum;
      out.Bx[0] *= inv; out.Bx[1] *= inv; out.By[0] *= inv; out.By[1] *= inv;
      out.muX *= inv; out.muY *= inv; out.muW *= inv; out.dXw *= inv; out.dYw *= inv;
      for (let k = 0; k < 3; k++) { out.Gx[k] *= inv; out.Gy[k] *= inv; out.Gw[k] *= inv; }
      for (let k = 0; k < 9; k++) out.PG[k] *= inv;
    }
    return out;
  }

  // ==================== Affordance Discovery & STM -> LTM Consolidation ====================
  function updateAffordances(agent, world, obs, prevCost, curCost) {
    const affs = agent.affordances;

    // 1. Discover or refine a contact affordance purely from felt contact force + T motion!
    if (obs.inContact && !obs.hitWall) {
      const fMag = Math.hypot(obs.fxLoc, obs.fyLoc);
      const tAccel = Math.hypot(obs.obsTaLocX, obs.obsTaLocY) + 0.25 * Math.abs(obs.obsAlpha);
      if (fMag > 0.65 && tAccel > 0.35) {
        // Outward normal from T surface toward pusher = opposite of force ON T
        const nx = -obs.fxLoc / fMag;
        const ny = -obs.fyLoc / fMag;
        // Estimated surface contact point (slightly inward so light taps never stop short in thin air)
        const rx = clamp(obs.plx - nx * (R_PUSH + 0.004), -0.42, 0.42);
        const ry = clamp(obs.ply - ny * (R_PUSH + 0.004), -0.45, 0.32);

        // Check if this matches an already-discovered affordance
        let matchIdx = -1;
        let bestMatchDist = 1e9;
        for (let i = 0; i < affs.length; i++) {
          const a = affs[i];
          const d = Math.hypot(a.rx - rx, a.ry - ry);
          const nDot = a.nx * nx + a.ny * ny;
          if (d < 0.145 && nDot > 0.72 && d < bestMatchDist) {
            bestMatchDist = d;
            matchIdx = i;
          }
        }

        const helpedGoal = curCost < prevCost - 0.0008;

        if (matchIdx >= 0) {
          const a = affs[matchIdx];
          // Refine contact geometry smoothly while still in STM (locks once LTM)
          const alpha = a.strength >= 0.65 ? 0.015 : 0.08;
          a.rx = (1 - alpha) * a.rx + alpha * rx;
          a.ry = (1 - alpha) * a.ry + alpha * ry;
          const nnx = (1 - alpha) * a.nx + alpha * nx;
          const nny = (1 - alpha) * a.ny + alpha * ny;
          const nl = Math.hypot(nnx, nny) || 1;
          a.nx = nnx / nl; a.ny = nny / nl;
          a.sx = a.rx + a.nx * (R_PUSH + 0.075);
          a.sy = a.ry + a.ny * (R_PUSH + 0.075);
          a.lastUsedAt = world.time;
          a.uses++;

          // Reinforce STM -> LTM when contact actually moves the T toward the target!
          // (NEVER clamp an already-LTM skill downward!)
          if (helpedGoal) {
            a.helpfulUses++;
            a.strength = Math.min(1.0, a.strength + 0.025);
          } else if (agent.coachActive) {
            a.strength = Math.max(a.strength, Math.min(0.85, a.strength + 0.014));
          } else if (a.strength < 0.60) {
            a.strength = Math.min(0.60, a.strength + 0.004);
          }
        } else if (affs.length < agent.maxAffordances) {
          // Brand-new Contact Affordance discovered in STM!
          const sx = rx + nx * (R_PUSH + 0.075);
          const sy = ry + ny * (R_PUSH + 0.075);
          affs.push({
            id: agent.nextAffId++,
            rx, ry, nx, ny, sx, sy,
            strength: agent.coachActive ? 0.42 : 0.30,
            uses: 1,
            helpfulUses: helpedGoal ? 1 : 0,
            recentVisits: 0,
            createdAt: world.time,
            lastUsedAt: world.time,
            source: agent.coachActive ? 'coach' : 'self',
          });
        }
      }
    }

    // 2. STM Decay & LTM Count (LTM >= 0.65 is permanent and never decays!)
    let ltm = 0;
    for (let i = affs.length - 1; i >= 0; i--) {
      const a = affs[i];
      a.recentVisits *= 0.992;
      if (a.strength >= 0.65) {
        ltm++;
      } else if (world.time - a.lastUsedAt > 10.0) {
        a.strength -= DT * 0.014;
        if (a.strength < 0.08 && affs.length > 3) {
          affs.splice(i, 1);
          if (agent.chosenAffIdx === i) agent.chosenAffIdx = -1;
          else if (agent.chosenAffIdx > i) agent.chosenAffIdx--;
        }
      }
    }
    agent.ltmCount = ltm;

    // Update human-readable developmental stage
    if (agent.coachActive) {
      agent.stageLabel = 'Coached Learning (' + affs.length + ' skills, ' + ltm + ' LTM)';
    } else if (affs.length < 4) {
      agent.stageLabel = 'Stage 1: Blank-Slate Discovery (' + affs.length + ' spots found)';
    } else if (ltm < 4) {
      agent.stageLabel = 'Stage 2: Building STM -> LTM Skills (' + affs.length + ' spots, ' + ltm + ' LTM)';
    } else {
      agent.stageLabel = 'Stage 3: Autonomous Push-T (' + ltm + ' LTM skills, ' + agent.slots.length + ' physics cards)';
    }
  }

  // ==================== Agent Learning Step ====================
  function learnAgent(agent, world, obs) {
    // 1. Update learned solid boundary map purely from touch
    updateLearnedBumpGrid(agent, obs);

    // 2. Update STM -> LTM discovered contact affordances
    const curCost = computePoseCost(world.tx, world.ty, world.theta, world.gx, world.gy, world.gtheta);
    const prevCost = Number.isFinite(agent.prevPoseCost) ? agent.prevPoseCost : curCost;
    updateAffordances(agent, world, obs, prevCost, curCost);
    agent.prevPoseCost = curCost;

    // 3. Soft-MOSAIC SE(2) Dynamics Learning (same principled core as Demo 05)
    const slots = agent.slots;
    let minErr = Infinity;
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
      if (stepErr != null) s.errSmooth = 0.85 * s.errSmooth + 0.15 * stepErr;
      const scoreErr = 0.55 * s.effErrSmooth + 1.0 * s.contactErrSmooth;
      if (scoreErr < minErr) minErr = scoreErr;
    }

    if (slots.length === 1) {
      slots[0].resp = 1.0; agent.activeSlotIdx = 0;
    } else {
      const temp = 0.36;
      let sumExp = 0;
      const exps = new Array(slots.length);
      for (let i = 0; i < slots.length; i++) {
        const s = slots[i];
        const scoreErr = 0.55 * s.effErrSmooth + 1.0 * s.contactErrSmooth;
        exps[i] = Math.exp(-(scoreErr - minErr) / temp);
        sumExp += exps[i];
      }
      let topIdx = 0, topResp = -1;
      for (let i = 0; i < slots.length; i++) {
        slots[i].resp = 0.80 * slots[i].resp + 0.20 * (exps[i] / sumExp);
        if (slots[i].resp > topResp) { topResp = slots[i].resp; topIdx = i; }
      }
      let rSum = 0;
      for (let i = 0; i < slots.length; i++) rSum += slots[i].resp;
      for (let i = 0; i < slots.length; i++) slots[i].resp /= rSum;
      agent.activeSlotIdx = topIdx;
      const settled = slots[topIdx];
      if (settled.resp > 0.65 && settled.id !== agent.lastSettledSlotId) {
        if (settled.maturity > 0.55 && world.time - settled.createdAt > 4.0) agent.recalls++;
        agent.lastSettledSlotId = settled.id;
      }
    }

    const active = slots[agent.activeSlotIdx];
    const effNorm = clamp((active.effErrSmooth - 0.35) / 2.2, 0, 1);
    const conNorm = clamp((active.contactErrSmooth - 0.42) / 2.3, 0, 1);
    agent.effSurprise = 0.88 * agent.effSurprise + 0.12 * effNorm;
    agent.contactSurprise = 0.85 * agent.contactSurprise + 0.15 * conNorm;
    agent.surprise = 0.88 * agent.surprise + 0.12 * Math.max(agent.effSurprise, agent.contactSurprise);

    // 4. Decoupled True Boredom (drives curious poking to discover missing sides of the T!)
    const goalKey = world.gx.toFixed(2) + ',' + world.gy.toFixed(2) + ',' + world.gtheta.toFixed(2);
    if (goalKey !== agent.lastGoalKey) {
      agent.lastGoalKey = goalKey;
      agent.bestPoseCostWindow = curCost;
      agent.progressTimer = 0;
      agent.boredom = Math.max(0, agent.boredom - 0.5);
      for (let i = 0; i < agent.affordances.length; i++) agent.affordances[i].recentVisits = 0;
    }

    const tMove = Math.hypot(world.tx - agent.lastTtx, world.ty - agent.lastTty) + 0.25 * Math.abs(wrapAngle(world.theta - agent.lastTth));
    agent.lastTtx = world.tx; agent.lastTty = world.ty; agent.lastTth = world.theta;

    if (curCost > agent.bestPoseCostWindow) {
      agent.bestPoseCostWindow += (curCost - agent.bestPoseCostWindow) * DT * 0.22;
    }
    if (curCost < agent.bestPoseCostWindow - 0.008) {
      agent.bestPoseCostWindow = curCost;
      agent.progressTimer = 0;
      agent.boredom = Math.max(0, agent.boredom - DT * 0.75);
    } else if (agent.behaviorMode === 'poke') {
      agent.progressTimer = 0;
    } else {
      agent.progressTimer += DT;
      if (agent.progressTimer > 1.8) {
        agent.boredom = clamp(agent.boredom + DT * (tMove < 0.0020 ? 0.40 : 0.20), 0, 1);
      } else {
        agent.boredom = Math.max(0, agent.boredom - DT * 0.08);
      }
    }

    // 5. Memory Reconsolidation
    const wasRecon = agent.reconsolidating;
    agent.reconsolidating = false;
    const needRecon =
      (active.maturity > 0.35 && agent.boredom > 0.42 && agent.surprise > 0.25) ||
      (active.maturity > 0.50 && agent.surprise > 0.50 && slots.length >= agent.maxSlots);
    if (needRecon) {
      agent.reconsolidating = true;
      if (!wasRecon && active.maturity > 0.55) {
        active.reconsolidationCount++;
        agent.reconsolidations++;
      }
      active.maturity = Math.max(0.22, active.maturity - DT * 0.9);
      active.PG[0] = Math.max(active.PG[0], 2.2);
      active.PG[4] = Math.max(active.PG[4], 2.2);
      active.PG[8] = Math.max(active.PG[8], 14.0);
      active.dXw *= 0.94; active.dYw *= 0.94;
    }

    // 6. Spawn specialist dynamics card when all existing mature slots are surprised
    if (slots.length < agent.maxSlots) {
      let allConfusedAndMature = true, anyImmature = false;
      for (let i = 0; i < slots.length; i++) {
        if (slots[i].maturity < 0.62 || slots[i].contactObs < 50) anyImmature = true;
        const scErr = Math.max(slots[i].effErrSmooth * 0.85, slots[i].contactErrSmooth);
        if (scErr < 1.08) allConfusedAndMature = false;
      }
      if (!anyImmature && allConfusedAndMature && agent.surprise > 0.46) {
        const fresh = createSlot(agent.nextSlotId++, world.time);
        fresh.resp = 0.85; fresh.errSmooth = 0.35; fresh.effErrSmooth = 0.30; fresh.contactErrSmooth = 0.35;
        for (let i = 0; i < slots.length; i++) slots[i].resp *= 0.15;
        slots.push(fresh);
        agent.activeSlotIdx = slots.length - 1;
        agent.lastSettledSlotId = fresh.id;
        agent.spawns++;
      }
    }

    for (let i = 0; i < slots.length; i++) {
      const s = slots[i];
      const isRec = agent.reconsolidating && i === agent.activeSlotIdx;
      updateSlot(s, obs, s.resp, isRec);
      if (!isRec && s.resp > 0.55) {
        if (s.effErrSmooth < 0.85 && s.contactErrSmooth < 0.95 && s.effObs > 28 && s.contactObs > 32) {
          s.maturity = Math.min(1.0, s.maturity + DT * 0.24);
        }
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

  // ==================== Forward Rollout Over DISCOVERED Affordances Only ====================
  function simulateAffordancePush(world, model, aff, angOff, fMag, horizonSteps) {
    const pushAng = Math.atan2(-aff.ny, -aff.nx) + angOff;
    const fx = Math.cos(pushAng) * fMag, fy = Math.sin(pushAng) * fMag;
    const tau0 = aff.rx * fy - aff.ry * fx;
    let tx = world.tx, ty = world.ty, th = world.theta;
    let vxL = Math.cos(th) * world.tvx + Math.sin(th) * world.tvy;
    let vyL = -Math.sin(th) * world.tvx + Math.cos(th) * world.tvy;
    let om = world.omega;
    const subDt = 0.065;
    const Gx = model.Gx, Gy = model.Gy, Gw = model.Gw;
    const cAx = Gx[0] * fx + Gx[1] * fy + Gx[2] * tau0;
    const cAy = Gy[0] * fx + Gy[1] * fy + Gy[2] * tau0;
    const cAl = Gw[0] * fx + Gw[1] * fy + Gw[2] * tau0;
    const activeSteps = Math.ceil(horizonSteps * 0.72);
    for (let s = 0; s < horizonSteps; s++) {
      const ap = s < activeSteps ? 1.0 : 0.0;
      vxL += (ap * cAx - model.muX * vxL + model.dXw * om) * subDt;
      vyL += (ap * cAy - model.muY * vyL + model.dYw * om) * subDt;
      om = clamp(om + (ap * cAl - model.muW * om) * subDt, -7.0, 7.0);
      const ct = Math.cos(th), st = Math.sin(th);
      tx += (ct * vxL - st * vyL) * subDt;
      ty += (st * vxL + ct * vyL) * subDt;
      th = wrapAngle(th + om * subDt);
    }
    return { tx, ty, th, fx, fy, tau0 };
  }

  // Pick a novel exploration poke angle around the T (preferring directions with NO discovered affordances yet!)
  function startCuriousPoke(agent, world) {
    agent.behaviorMode = 'poke';
    agent.pokePhase = 'outer';
    agent.pokeTimer = 2.4;
    agent.boredom = Math.max(0.15, agent.boredom * 0.35);

    const affs = agent.affordances;
    let bestAng = agent.rng() * Math.PI * 2;
    let bestOff = (agent.rng() * 2 - 1) * 0.16;
    let bestNovelty = -Infinity;

    for (let k = 0; k < 16; k++) {
      const ang = (k / 16) * Math.PI * 2 + (agent.rng() - 0.5) * 0.25;
      const off = (agent.rng() * 2 - 1) * 0.18;
      // Check how far this approach direction is from existing affordances & recent pokes
      let minAngDist = Math.PI;
      for (let i = 0; i < affs.length; i++) {
        const aAng = Math.atan2(affs[i].sy, affs[i].sx);
        const d = Math.abs(wrapAngle(ang - aAng));
        if (d < minAngDist) minAngDist = d;
      }
      let recentPen = 0;
      for (let i = 0; i < agent.pokeHistory.length; i++) {
        const d = Math.abs(wrapAngle(ang - agent.pokeHistory[i]));
        if (d < 0.55) recentPen += (0.55 - d);
      }
      // Make sure outer staging point is inside arena walls
      const ct = Math.cos(world.theta), st = Math.sin(world.theta);
      const ox = Math.cos(ang) * 0.52, oy = Math.sin(ang) * 0.52;
      const wx = world.tx + ct * ox - st * oy;
      const wy = world.ty + st * ox + ct * oy;
      const wallPen = (Math.abs(wx) > ARENA_X - R_PUSH - 0.04 || Math.abs(wy) > ARENA_Y - R_PUSH - 0.04) ? -3.0 : 0;

      const nov = minAngDist - 0.7 * recentPen + wallPen + agent.rng() * 0.15;
      if (nov > bestNovelty) {
        bestNovelty = nov;
        bestAng = ang;
        bestOff = off;
      }
    }
    agent.pokeAngle = bestAng;
    agent.pokeOffset = bestOff;
    agent.pokeHistory.push(bestAng);
    if (agent.pokeHistory.length > 8) agent.pokeHistory.shift();
  }

  // External Coach planner (ONLY runs when agent.coachActive === true!)
  // Guides the robot physically toward a helpful push face on the T so the robot experiences & internalizes it!
  function planCoachGuidance(agent, world) {
    const ct = Math.cos(world.theta), st = Math.sin(world.theta);
    const model = agent.blendedModel;
    const distToGoal = Math.hypot(world.tx - world.gx, world.ty - world.gy);
    const angToGoal = Math.abs(wrapAngle(world.theta - world.gtheta));
    const closeFine = distToGoal < 0.28 && angToGoal < 0.55;
    const fMag = closeFine ? 1.8 : 4.2;

    // Pick a Coach spot that BOTH reduces goal cost AND preferentially exposes undiscovered spots!
    let bestIdx = 0, bestScore = Infinity;
    for (let i = 0; i < COACH_SPOTS.length; i++) {
      const sp = COACH_SPOTS[i];
      const sx = sp.rx + sp.nx * (R_PUSH + 0.075);
      const sy = sp.ry + sp.ny * (R_PUSH + 0.075);
      const swx = world.tx + ct * sx - st * sy;
      const swy = world.ty + st * sx + ct * sy;
      if (Math.abs(swx) > ARENA_X - R_PUSH - 0.03 || Math.abs(swy) > ARENA_Y - R_PUSH - 0.03) continue;

      const sim = simulateAffordancePush(world, model, sp, 0, fMag, 5);
      const predCost = computePoseCost(sim.tx, sim.ty, sim.th, world.gx, world.gy, world.gtheta);

      // Strong curriculum bonus for exposing sides of the T the robot hasn't mapped yet!
      let knownUses = 0;
      for (let j = 0; j < agent.affordances.length; j++) {
        const a = agent.affordances[j];
        if (Math.hypot(a.rx - sp.rx, a.ry - sp.ry) < 0.16 && (a.nx * sp.nx + a.ny * sp.ny) > 0.7) {
          knownUses += a.uses;
        }
      }
      const teachBonus = knownUses < 12 ? -0.14 : knownUses < 35 ? -0.04 : 0.0;
      const sc = predCost + teachBonus;
      if (sc < bestScore) { bestScore = sc; bestIdx = i; }
    }
    agent.coachSpotIdx = bestIdx;
    agent.chosenStrength = world.iou >= GOAL_IOU_THRESH ? 0 : fMag;
    agent.behaviorMode = 'coach';
    agent.modeText = 'Coach guiding hand to teach push skill (' + agent.affordances.length + ' learned, ' + agent.ltmCount + ' LTM)';
  }

  // Autonomous Behavioral Planner (ZERO Coach, ZERO hardcoded patches, ZERO hardcoded orbit!)
  function planBehavior(agent, world) {
    if (agent.coachActive) {
      planCoachGuidance(agent, world);
      return;
    }

    const affs = agent.affordances;
    const model = agent.blendedModel;
    const curCost = computePoseCost(world.tx, world.ty, world.theta, world.gx, world.gy, world.gtheta);

    // If aligned inside target, gently hold!
    if (world.iou >= GOAL_IOU_THRESH) {
      agent.behaviorMode = 'skill';
      agent.chosenStrength = 0;
      agent.predictedEndPose = { tx: world.tx, ty: world.ty, th: world.theta };
      agent.modeText = 'Holding T-block in target (' + Math.round(world.iou * 100) + '% match)';
      return;
    }

    // If currently in an active curious poke, let it finish (or stop early right after bumping & discovering!)
    if (agent.behaviorMode === 'poke' && agent.pokeTimer > 0) {
      return;
    }

    // If blank slate (0 discovered affordances) -> POKE to discover!
    if (affs.length === 0) {
      startCuriousPoke(agent, world);
      agent.modeText = 'Blank slate: poking around object to discover contact!';
      return;
    }

    const ct = Math.cos(world.theta), st = Math.sin(world.theta);
    const plx = ct * (world.px - world.tx) + st * (world.py - world.ty);
    const ply = -st * (world.px - world.tx) + ct * (world.py - world.ty);
    const pAng = Math.atan2(ply, plx);

    const distToGoal = Math.hypot(world.tx - world.gx, world.ty - world.gy);
    const angToGoal = Math.abs(wrapAngle(world.theta - world.gtheta));
    const veryClose = distToGoal < 0.14 && angToGoal < 0.34;
    const closeFine = distToGoal < 0.32 && angToGoal < 0.65;
    const strengths = veryClose ? [0.42, 1.0, 2.0] : closeFine ? [1.0, 2.3, 4.0] : [2.6, 5.4];
    const angles = [-0.26, 0.0, 0.26];
    const horizonSteps = veryClose ? 4 : closeFine ? 5 : 7;
    const infoWeight = 0.006 * agent.contactSurprise + 0.008 * agent.boredom;

    let bestScore = Infinity;
    let bestPredCost = Infinity;
    let bestIdx = -1;
    let bestAngle = 0;
    let bestStrength = strengths[0];
    let bestSim = null;

    for (let i = 0; i < affs.length; i++) {
      const a = affs[i];
      const swx = world.tx + ct * a.sx - st * a.sy;
      const swy = world.ty + st * a.sx + ct * a.sy;
      if (Math.abs(swx) > ARENA_X - R_PUSH - 0.02 || Math.abs(swy) > ARENA_Y - R_PUSH - 0.02) continue;

      const arcDist = Math.abs(wrapAngle(Math.atan2(a.sy, a.sx) - pAng));
      const ltmBonus = a.strength >= 0.65 ? -0.006 : 0.0;

      for (let ai = 0; ai < angles.length; ai++) {
        for (let si = 0; si < strengths.length; si++) {
          const sim = simulateAffordancePush(world, model, a, angles[ai], strengths[si], horizonSteps);
          const predCost = computePoseCost(sim.tx, sim.ty, sim.th, world.gx, world.gy, world.gtheta);
          let wallCost = 0;
          const ox = Math.abs(sim.tx) - (OBJ_LIM_X - 0.06);
          const oy = Math.abs(sim.ty) - (OBJ_LIM_Y - 0.06);
          if (ox > 0) wallCost += 1.6 * ox * ox + 0.25 * ox;
          if (oy > 0) wallCost += 1.6 * oy * oy + 0.25 * oy;

          const travelCost = 0.008 * arcDist;
          const persistBonus = (i === agent.chosenAffIdx) ? -0.007 : 0.0;
          const infoBonus = infoWeight > 1e-4
            ? -infoWeight * Math.min(2.5, Math.sqrt(quadForm3(model.PG, sim.fx * 0.2, sim.fy * 0.2, sim.tau0 * 0.5)))
            : 0;
          const repeatPen = agent.boredom > 0.22 ? 0.028 * agent.boredom * a.recentVisits : 0;

          const sc = predCost + wallCost + travelCost + persistBonus + ltmBonus + infoBonus + repeatPen;
          if (sc < bestScore) {
            bestScore = sc;
            bestPredCost = predCost;
            bestIdx = i;
            bestAngle = angles[ai];
            bestStrength = strengths[si];
            bestSim = sim;
          }
        }
      }
    }

    // CRUCIAL EMERGENT RULE:
    // If NONE of our currently discovered affordances can meaningfully reduce pose cost
    // (relative improvement check so we never punt the T when already close!), OR True Boredom spikes,
    // trigger a Curious Poke to discover a new contact surface!
    const cantImprove = bestIdx === -1 || (world.iou < 0.35 && bestPredCost > curCost * 0.992 && affs.length < 10);
    const boredForNewSpot = agent.boredom > 0.70 && affs.length < 10 && world.iou < 0.35;

    if (cantImprove || boredForNewSpot) {
      startCuriousPoke(agent, world);
      agent.bestPoseCostWindow = curCost;
      agent.progressTimer = 0;
      agent.modeText = cantImprove
        ? 'No known push spot helps here — poking new side to discover skill!'
        : 'Boredom! Exploring new side of T-block to expand skills';
      return;
    }

    // Once >=8 spots are known, high Boredom triggers a clean skill-switching escape (not a violent blind poke!)
    if (agent.boredom > 0.72 && affs.length >= 8) {
      let bestAlt = bestIdx, bestAltScore = -Infinity;
      for (let i = 0; i < affs.length; i++) {
        const a = affs[i];
        const swx = world.tx + ct * a.sx - st * a.sy;
        const swy = world.ty + st * a.sx + ct * a.sy;
        if (Math.abs(swx) > ARENA_X - R_PUSH - 0.02 || Math.abs(swy) > ARENA_Y - R_PUSH - 0.02) continue;
        const sc = -a.recentVisits * 1.5 + (i === agent.chosenAffIdx ? -2.0 : 0) + a.strength * 0.5;
        if (sc > bestAltScore) { bestAltScore = sc; bestAlt = i; }
      }
      bestIdx = bestAlt;
      bestStrength = closeFine ? 1.8 : 3.6;
      agent.boredom = 0.22;
      agent.bestPoseCostWindow = curCost;
      agent.progressTimer = 0;
      affs[bestIdx].recentVisits += 1.2;
    }

    agent.behaviorMode = 'skill';
    agent.chosenAffIdx = bestIdx;
    agent.chosenAngle = bestAngle;
    agent.chosenStrength = bestStrength;
    agent.predictedEndPose = bestSim;
    const chosen = affs[bestIdx];
    if (world.inContact) chosen.recentVisits += 0.08;

    const tier = chosen.strength >= 0.65 ? 'LTM' : 'STM';
    if (agent.reconsolidating) {
      agent.modeText = 'Reconsolidation: thawing stale physics on ' + tier + ' skill #' + chosen.id;
    } else if (agent.effSurprise > 0.38) {
      agent.modeText = 'Motor surprise! Probing effector response';
    } else if (agent.contactSurprise > 0.35) {
      agent.modeText = 'Physics surprise! Testing ' + tier + ' skill #' + chosen.id + ' to learn pivot';
    } else {
      agent.modeText = 'Using ' + tier + ' skill #' + chosen.id + ' (' + describeModel(model).summary + ')';
    }
  }

  // ==================== Low-Level Motor Execution (Uses ONLY Learned bumpGrid!) ====================
  function computeAction(agent, world) {
    agent.planCounter++;
    if (agent.pokeTimer > 0) agent.pokeTimer = Math.max(0, agent.pokeTimer - DT);

    if (agent.planCounter % 5 === 1 || agent.predictedEndPose == null) {
      planBehavior(agent, world);
    }

    const ct = Math.cos(world.theta), st = Math.sin(world.theta);
    const plx = ct * (world.px - world.tx) + st * (world.py - world.ty);
    const ply = -st * (world.px - world.tx) + ct * (world.py - world.ty);
    const model = agent.blendedModel;

    let goalLocX = plx, goalLocY = ply, maxSpd = 1.4, pushingNow = false;

    if (agent.behaviorMode === 'coach' && agent.coachActive) {
      // External Coach physically guides the robot around the T onto COACH_SPOTS[coachSpotIdx]
      const sp = COACH_SPOTS[agent.coachSpotIdx];
      const sx = sp.rx + sp.nx * (R_PUSH + 0.075);
      const sy = sp.ry + sp.ny * (R_PUSH + 0.075);
      const dNorm = (plx - sp.rx) * sp.nx + (ply - sp.ry) * sp.ny;
      const dTang = Math.abs((plx - sp.rx) * (-sp.ny) + (ply - sp.ry) * sp.nx);
      const ready = dNorm > R_PUSH - 0.06 && dNorm < R_PUSH + 0.14 && dTang < 0.125;

      if (agent.chosenStrength <= 0.01) {
        goalLocX = sx; goalLocY = sy; maxSpd = 0.5;
      } else if (ready) {
        const penTarget = clamp(agent.chosenStrength / K_CONTACT, 0.008, 0.048);
        goalLocX = sp.rx + sp.nx * (R_PUSH - penTarget);
        goalLocY = sp.ry + sp.ny * (R_PUSH - penTarget);
        maxSpd = clamp(0.20 + 0.16 * agent.chosenStrength, 0.20, 1.25);
        pushingNow = true;
      } else {
        // Coach guides robot smoothly around T along safe outer arc ONLY when angularly far from staging point
        const curAng = Math.atan2(ply, plx);
        const targAng = Math.atan2(sy, sx);
        let dAng = wrapAngle(targAng - curAng);
        if (Math.abs(dAng) > 0.52) {
          const orbitR = 0.54;
          const testAng = curAng + Math.sign(dAng || 1) * 0.55;
          const twx = world.tx + ct * (Math.cos(testAng) * orbitR) - st * (Math.sin(testAng) * orbitR);
          const twy = world.ty + st * (Math.cos(testAng) * orbitR) + ct * (Math.sin(testAng) * orbitR);
          if (Math.abs(twx) > ARENA_X - R_PUSH - 0.03 || Math.abs(twy) > ARENA_Y - R_PUSH - 0.03) {
            dAng = dAng > 0 ? dAng - 2 * Math.PI : dAng + 2 * Math.PI;
          }
          const stepAng = curAng + clamp(dAng, -0.60, 0.60);
          goalLocX = Math.cos(stepAng) * orbitR;
          goalLocY = Math.sin(stepAng) * orbitR;
          maxSpd = 1.65;
        } else {
          goalLocX = sx; goalLocY = sy; maxSpd = 1.55;
        }
      }
      agent.plannedPath = [[goalLocX, goalLocY]];
    } else if (agent.behaviorMode === 'poke') {
      // Curious Poke Discovery: approach an outer point on pokeAngle, then poke inward until contact!
      const ca = Math.cos(agent.pokeAngle), sa = Math.sin(agent.pokeAngle);
      const tx = -sa, ty = ca; // lateral tangent so we probe wings/stem too
      const outerX = ca * 0.54 + tx * agent.pokeOffset;
      const outerY = sa * 0.54 + ty * agent.pokeOffset;
      const innerX = tx * agent.pokeOffset;
      const innerY = ty * agent.pokeOffset;

      if (agent.pokePhase === 'outer') {
        // Route to outer poke staging point using our OWN learned bumpGrid!
        if (agent.planCounter % 5 === 1 || agent.plannedPath.length === 0) {
          agent.plannedPath = planPathOnLearnedGrid(agent, world, plx, ply, outerX, outerY);
        }
        const wp = agent.plannedPath[Math.min(1, agent.plannedPath.length - 1)] || [outerX, outerY];
        goalLocX = wp[0]; goalLocY = wp[1]; maxSpd = 1.55;
        if (Math.hypot(plx - outerX, ply - outerY) < 0.13) {
          agent.pokePhase = 'inward';
        }
      } else {
        // Poke straight inward toward object frame to feel the surface!
        goalLocX = innerX; goalLocY = innerY; maxSpd = 0.95;
        pushingNow = true;
        agent.plannedPath = [[innerX, innerY]];
        // Once we've made solid contact for ~0.25s (enough to map surface & learn affordance), finish poke!
        if (world.inContact && Math.hypot(world.contactFx, world.contactFy) > 0.8) {
          agent.pokeTimer = Math.min(agent.pokeTimer, 0.25);
        }
        // Or if we passed right through empty air without hitting anything, stop early!
        if (!world.inContact && Math.hypot(plx - innerX, ply - innerY) < 0.10) {
          agent.pokeTimer = 0;
        }
      }
    } else if (agent.chosenAffIdx >= 0 && agent.chosenAffIdx < agent.affordances.length && agent.chosenStrength > 0.01) {
      // Autonomous Skill Execution: route via LEARNED bumpGrid Dijkstra (ZERO hardcoded orbit!)
      const aff = agent.affordances[agent.chosenAffIdx];
      const tangX = -aff.ny, tangY = aff.nx;
      const dNorm = (plx - aff.rx) * aff.nx + (ply - aff.ry) * aff.ny;
      const dTang = Math.abs((plx - aff.rx) * tangX + (ply - aff.ry) * tangY);
      const readyToPush = dNorm > R_PUSH - 0.075 && dNorm < R_PUSH + 0.14 && dTang < 0.135;

      if (readyToPush) {
        const pushAng = Math.atan2(-aff.ny, -aff.nx) + agent.chosenAngle;
        const pdx = Math.cos(pushAng), pdy = Math.sin(pushAng);
        const tangComp = pdx * tangX + pdy * tangY;
        const basePen = clamp(agent.chosenStrength / K_CONTACT, 0.006, 0.052);
        // Gentle closed-loop tactile reach: press +1.2cm deeper only until bumper feels contact
        const penTarget = world.inContact ? basePen : clamp(basePen + 0.012, 0.014, 0.050);
        goalLocX = aff.rx + aff.nx * (R_PUSH - penTarget) + tangX * tangComp * 0.03;
        goalLocY = aff.ry + aff.ny * (R_PUSH - penTarget) + tangY * tangComp * 0.03;
        maxSpd = clamp(0.18 + 0.16 * agent.chosenStrength, 0.18, 1.35);
        pushingNow = true;
        agent.plannedPath = [[goalLocX, goalLocY]];
      } else {
        // Plan detour ONLY on the agent's own learned bumpGrid (follow immediate next waypoint, no corner-cutting!)
        if (agent.planCounter % 5 === 1 || agent.plannedPath.length === 0) {
          agent.plannedPath = planPathOnLearnedGrid(agent, world, plx, ply, aff.sx, aff.sy);
        }
        const lookIdx = Math.min(1, agent.plannedPath.length - 1);
        const wp = agent.plannedPath[lookIdx] || [aff.sx, aff.sy];
        goalLocX = wp[0]; goalLocY = wp[1];
        maxSpd = 1.65;
      }
    } else {
      // Holding inside target
      agent.plannedPath = [];
      return {
        ux: clamp(-world.pvx * 1.2, -U_MAX, U_MAX),
        uy: clamp(-world.pvy * 1.2, -U_MAX, U_MAX),
      };
    }

    // Convert desired local waypoint to world velocity & effector command via learned B_hat
    const gwx = world.tx + ct * goalLocX - st * goalLocY;
    const gwy = world.ty + st * goalLocX + ct * goalLocY;
    const surfVwx = world.tvx - world.omega * (st * goalLocX + ct * goalLocY);
    const surfVwy = world.tvy + world.omega * (ct * goalLocX - st * goalLocY);

    const ex = gwx - world.px, ey = gwy - world.py;
    const ed = Math.hypot(ex, ey);
    const desSpd = (!pushingNow && agent.plannedPath.length > 2)
      ? maxSpd
      : Math.min(maxSpd, ed * (pushingNow ? 12.0 : 8.5));
    const vDesX = (ed > 1e-4 ? (ex / ed) * desSpd : 0) + (pushingNow ? surfVwx * 0.90 : 0);
    const vDesY = (ed > 1e-4 ? (ey / ed) * desSpd : 0) + (pushingNow ? surfVwy * 0.90 : 0);
    const axDes = (vDesX - world.pvx) * 10.5 + MU_PUSH * world.pvx;
    const ayDes = (vDesY - world.pvy) * 10.5 + MU_PUSH * world.pvy;

    const b00 = model.Bx[0], b01 = model.Bx[1], b10 = model.By[0], b11 = model.By[1];
    const reg = 0.08;
    const h00 = b00 * b00 + b10 * b10 + reg;
    const h01 = b00 * b01 + b10 * b11;
    const h11 = b01 * b01 + b11 * b11 + reg;
    const det = h00 * h11 - h01 * h01;
    const r0 = b00 * axDes + b10 * ayDes;
    const r1 = b01 * axDes + b11 * ayDes;
    let ux = (h11 * r0 - h01 * r1) / det;
    let uy = (-h01 * r0 + h00 * r1) / det;

    if (agent.effSurprise > 0.30 && !world.inContact) {
      agent.probePhase += 0.45;
      const amp = 4.2 * agent.effSurprise;
      ux += Math.cos(agent.probePhase) * amp;
      uy += Math.sin(agent.probePhase * 1.47) * amp;
    }

    const uMag = Math.hypot(ux, uy);
    if (uMag > U_MAX) { ux = (ux / uMag) * U_MAX; uy = (uy / uMag) * U_MAX; }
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
    T_BOXES, T_KEYPOINTS, GRID_N, GRID_HALF, GRID_CELL,
    GOAL_IOU_THRESH, REGIMES,
    clamp, wrapAngle, computeTIoU, computePoseCost, computeTrueG,
    describeModel, cellToLoc, locToCell,
    createWorld, resetPoseAndGoal, spawnGoal, setRegime, triggerGust,
    stepWorld, createAgent, computeAction, learnAgent, stepEpisode,
  };
});
