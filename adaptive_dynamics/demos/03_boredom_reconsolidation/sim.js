// Demo 03: Soft Surprise + True Boredom (Decoupled from Static Surprise) + Memory Reconsolidation
// Fixes the "Surprise Limbo / Jitter Reward-Hack" where a stale locked memory kept Surprise ~50%,
// suppressing Boredom and causing the robot to jitter in place without touching the stationary box.

(function (global) {
  'use strict';

  const DT = 1 / 60;
  const ARENA_X = 1.5;
  const ARENA_Y = 1.0;
  const OBJ_LIM_X = ARENA_X - 0.28;
  const OBJ_LIM_Y = ARENA_Y - 0.26;
  const R_AGENT = 0.095;
  const R_OBJ = 0.125;
  const R_GOAL = 0.21;
  const R_HAZARD = 0.17;
  const AGENT_GAIN = 14.0;
  const AGENT_DRAG = 5.5;
  const CONTACT_K = 165.0;
  const CONTACT_C = 14.0;
  const CONTACT_MAX = 16.0;
  const GOAL_HOLD_TIME = 0.38;

  function rot2(deg) {
    const rad = (deg * Math.PI) / 180;
    const c = Math.cos(rad);
    const s = Math.sin(rad);
    return [c, -s, s, c];
  }

  function makeRegimes() {
    return [
      {
        id: 'normal',
        name: 'Normal Block',
        short: 'Normal Box',
        color: '#3b82f6',
        desc: 'Normal Box: slides straight where pushed. Robot pushes directly from behind.',
        B: [1, 0, 0, 1],
        M: [1, 0, 0, 1],
        mu: 3.2,
        w0: [0, 0],
        Wp: [0, 0, 0, 0],
        anchor: null,
      },
      {
        id: 'skew',
        name: 'Crooked Wheels (+68°)',
        short: 'Crooked (+68°)',
        color: '#f59e0b',
        desc: 'Crooked Wheels (+68°): pushing straight makes the box veer 68° sideways. Robot swings to the flank to push obliquely.',
        B: [1, 0, 0, 1],
        M: rot2(68),
        mu: 3.0,
        w0: [0, 0],
        Wp: [0, 0, 0, 0],
        anchor: null,
      },
      {
        id: 'bungee',
        name: 'Bungee-Tethered Box',
        short: 'Bungee',
        color: '#a855f7',
        desc: 'Bungee-Tethered Box: elastic cord pulls box toward (-0.95, 0.45). Must over-push & arc against pull.',
        B: [1, 0, 0, 1],
        M: [1.05, 0, 0, 1.05],
        mu: 2.6,
        w0: [-0.95 * 1.15, 0.45 * 1.15],
        Wp: [-1.15, 0, 0, -1.15],
        anchor: [-0.95, 0.45],
      },
      {
        id: 'ice',
        name: 'Icy Floor + Drift',
        short: 'Ice + Drift',
        color: '#06b6d4',
        desc: 'Icy Floor + Drift: ultra-slippery surface with cross-drift. Requires soft taps & braking to avoid overshoot.',
        B: [1, 0, 0, 1],
        M: [1.1, 0, 0, 1.1],
        mu: 0.42,
        w0: [0.22, -0.20],
        Wp: [0, 0, 0, 0],
        anchor: null,
      },
      {
        id: 'flipped',
        name: 'Reversed Controls',
        short: 'Reversed',
        color: '#ec4899',
        desc: 'Reversed Controls: robot motors are inverted (B = -I) AND box skews -55°.',
        B: [-1, 0, 0, -1],
        M: rot2(-55),
        mu: 2.9,
        w0: [0, 0],
        Wp: [0, 0, 0, 0],
        anchor: null,
      },
    ];
  }

  function createRng(seed) {
    let a = seed >>> 0;
    return function () {
      a |= 0;
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function clamp(v, lo, hi) {
    return v < lo ? lo : v > hi ? hi : v;
  }

  function mat2Vec(M, x, y) {
    return [M[0] * x + M[1] * y, M[2] * x + M[3] * y];
  }

  function dampedInv2(M, reg) {
    const a = M[0], b = M[1], c = M[2], d = M[3];
    const s00 = a * a + b * b + reg;
    const s01 = a * c + b * d;
    const s11 = c * c + d * d + reg;
    const det = s00 * s11 - s01 * s01;
    if (det < 1e-9) return [0, 0, 0, 0];
    const inv = 1 / det;
    const i00 = s11 * inv, i01 = -s01 * inv, i11 = s00 * inv;
    return [
      a * i00 + c * i01,
      a * i01 + c * i11,
      b * i00 + d * i01,
      b * i01 + d * i11,
    ];
  }

  function createTaskStream(seed) {
    const rng = createRng(seed);
    const hazards = [
      { x: 0.0, y: 0.44, r: R_HAZARD },
      { x: 0.0, y: -0.44, r: R_HAZARD },
    ];
    const goalSpots = [
      { x: 0.78, y: 0.48 },
      { x: -0.78, y: -0.46 },
      { x: 0.78, y: -0.48 },
      { x: -0.78, y: 0.46 },
      { x: 0.65, y: 0.0 },
      { x: -0.65, y: 0.0 },
    ];
    let idx = Math.floor(rng() * goalSpots.length);
    function nextGoal(avoidX, avoidY) {
      let best = goalSpots[0];
      let bestScore = -1e9;
      for (let tries = 0; tries < 8; tries++) {
        idx = (idx + 1 + Math.floor(rng() * (goalSpots.length - 1))) % goalSpots.length;
        const base = goalSpots[idx];
        const gx = clamp(base.x + (rng() - 0.5) * 0.18, -ARENA_X + 0.42, ARENA_X - 0.42);
        const gy = clamp(base.y + (rng() - 0.5) * 0.16, -ARENA_Y + 0.36, ARENA_Y - 0.36);
        let clear = true;
        for (const h of hazards) {
          if (Math.hypot(gx - h.x, gy - h.y) < h.r + R_GOAL + 0.18) { clear = false; break; }
        }
        if (!clear) continue;
        const dist = Math.hypot(gx - avoidX, gy - avoidY);
        if (dist > bestScore) { bestScore = dist; best = { x: gx, y: gy }; }
        if (dist > 1.15) return best;
      }
      return best;
    }
    return { hazards, nextGoal, rng };
  }

  function createWorld(hazards, initialGoal) {
    return {
      qx: -0.95, qy: 0.0, vqx: 0, vqy: 0,
      px: -0.58, py: 0.0, vpx: 0, vpy: 0,
      goal: { x: initialGoal.x, y: initialGoal.y },
      hazards: hazards.map((h) => ({ ...h })),
      goalHold: 0, goalsScored: 0, crashes: 0,
      crashCooldown: 0, crashFlash: 0, goalFlash: 0,
      contactActive: false, contactFn: 0, contactNx: 0, contactNy: 0,
      trailObj: [], trailAgent: [], t: 0,
    };
  }

  // Trap 1: Zero-surprise corner deadlock (from Screenshot #1)
  function applyCornerTrap(world) {
    world.px = -0.22;
    world.py = -OBJ_LIM_Y + 0.01;
    world.vpx = 0; world.vpy = 0;
    world.qx = -0.62;
    world.qy = -OBJ_LIM_Y + 0.02;
    world.vqx = 0; world.vqy = 0;
    world.goal = { x: 0.78, y: -0.50 };
    world.goalHold = 0;
    world.trailObj = []; world.trailAgent = [];
  }

  // Trap 2: Surprise-Limbo Jitter Trap (from Screenshot #2!)
  // Real physics = Crooked (+68°), Box at (-0.42, -0.72), Robot hovering above,
  // and agent's Locked Memory #1 has hallucinated "Skew +64° · Spring 1.7 · Ice μ=0.2"
  // calibrated so static free-motion error pins Surprise around ~52% (below spawn, above Demo 02 boredom!).
  function applyLimboJitterTrap(world, agent) {
    world.px = -0.42;
    world.py = -OBJ_LIM_Y + 0.02;
    world.vpx = 0; world.vpy = 0;
    world.qx = -0.35;
    world.qy = -0.42;
    world.vqx = 0; world.vqy = 0;
    world.goal = { x: 0.78, y: -0.50 };
    world.goalHold = 0;
    world.trailObj = []; world.trailAgent = [];

    if (agent && agent.archive && agent.archive.length > 0) {
      const m = agent.archive[0];
      m.B = [1, 0, 0, 1];
      m.M = rot2(64);
      m.mu = 0.22;
      // Hallucinated spring pulls straight toward Drop Zone (0.78, -0.50), causing Demo 02
      // to hover/jitter in Surprise Limbo while Demo 03 gets bored, reconsolidates, and scores!
      m.w0 = [1.05, -0.70];
      m.Wp = [-1.7, 0, 0, -1.7];
      m.maturity = 1.0;
      m.contactSamples = 80;
      m.motionSamples = 200;
      m.errEff = 0.04;
      m.errObjFree = 1.15;
      m.errObjContact = 0.18;
    }
  }

  function stepWorld(world, regime, uCmd, gustObj, gustAg, nextGoalFn) {
    const ux = clamp(uCmd[0], -1, 1);
    const uy = clamp(uCmd[1], -1, 1);

    const dx = world.px - world.qx;
    const dy = world.py - world.qy;
    const dist = Math.hypot(dx, dy);
    const minDist = R_AGENT + R_OBJ;
    let fn = 0, nx = 0, ny = 0;

    if (dist < minDist && dist > 1e-6) {
      nx = dx / dist; ny = dy / dist;
      const overlap = minDist - dist;
      const vRel = (world.vqx - world.vpx) * nx + (world.vqy - world.vpy) * ny;
      fn = clamp(CONTACT_K * overlap + CONTACT_C * Math.max(0, vRel), 0, CONTACT_MAX);
    }

    world.contactActive = fn > 0.05;
    world.contactFn = fn; world.contactNx = nx; world.contactNy = ny;

    const bu = mat2Vec(regime.B, ux * AGENT_GAIN, uy * AGENT_GAIN);
    const aqx = bu[0] - AGENT_DRAG * world.vqx - 0.25 * fn * nx + gustAg[0];
    const aqy = bu[1] - AGENT_DRAG * world.vqy - 0.25 * fn * ny + gustAg[1];

    const mf = mat2Vec(regime.M, fn * nx, fn * ny);
    const wp = mat2Vec(regime.Wp, world.px, world.py);
    const apx = mf[0] - regime.mu * world.vpx + regime.w0[0] + wp[0] + gustObj[0];
    const apy = mf[1] - regime.mu * world.vpy + regime.w0[1] + wp[1] + gustObj[1];

    world.vqx += aqx * DT; world.vqy += aqy * DT;
    world.qx += world.vqx * DT; world.qy += world.vqy * DT;
    world.vpx += apx * DT; world.vpy += apy * DT;
    world.px += world.vpx * DT; world.py += world.vpy * DT;

    const wallBounce = (pos, vel, lim) => pos > lim ? [lim, -Math.abs(vel) * 0.45] : pos < -lim ? [-lim, Math.abs(vel) * 0.45] : [pos, vel];
    [world.qx, world.vqx] = wallBounce(world.qx, world.vqx, ARENA_X - R_AGENT);
    [world.qy, world.vqy] = wallBounce(world.qy, world.vqy, ARENA_Y - R_AGENT);
    [world.px, world.vpx] = wallBounce(world.px, world.vpx, OBJ_LIM_X);
    [world.py, world.vpy] = wallBounce(world.py, world.vpy, OBJ_LIM_Y);

    const dx2 = world.px - world.qx, dy2 = world.py - world.qy;
    const d2 = Math.hypot(dx2, dy2);
    if (d2 < minDist * 0.72 && d2 > 1e-6) {
      const push = (minDist * 0.72 - d2) * 0.5;
      const cnx = dx2 / d2, cny = dy2 / d2;
      world.px = clamp(world.px + cnx * push, -OBJ_LIM_X, OBJ_LIM_X);
      world.py = clamp(world.py + cny * push, -OBJ_LIM_Y, OBJ_LIM_Y);
      world.qx = clamp(world.qx - cnx * push, -ARENA_X + R_AGENT, ARENA_X - R_AGENT);
      world.qy = clamp(world.qy - cny * push, -ARENA_Y + R_AGENT, ARENA_Y - R_AGENT);
    }

    let crashed = false;
    world.crashCooldown = Math.max(0, world.crashCooldown - DT);
    world.crashFlash = Math.max(0, world.crashFlash - DT * 2.5);
    world.goalFlash = Math.max(0, world.goalFlash - DT * 2.5);

    for (const h of world.hazards) {
      const hd = Math.hypot(world.px - h.x, world.py - h.y);
      if (hd < h.r + R_OBJ * 0.72) {
        if (world.crashCooldown <= 0) {
          world.crashes += 1; world.crashCooldown = 0.7; world.crashFlash = 1.0; crashed = true;
        }
        const hnx = hd > 1e-5 ? (world.px - h.x) / hd : 1;
        const hny = hd > 1e-5 ? (world.py - h.y) / hd : 0;
        world.px = clamp(h.x + hnx * (h.r + R_OBJ * 0.95), -OBJ_LIM_X, OBJ_LIM_X);
        world.py = clamp(h.y + hny * (h.r + R_OBJ * 0.95), -OBJ_LIM_Y, OBJ_LIM_Y);
        world.vpx = hnx * 0.8; world.vpy = hny * 0.8;
      }
    }

    let scored = false;
    if (Math.hypot(world.px - world.goal.x, world.py - world.goal.y) < R_GOAL + 0.03 && Math.hypot(world.vpx, world.vpy) < 1.35) {
      world.goalHold += DT;
      if (world.goalHold >= GOAL_HOLD_TIME) {
        world.goalsScored += 1; world.goalHold = 0; world.goalFlash = 1.0; scored = true;
        if (nextGoalFn) {
          const ng = nextGoalFn(world.px, world.py);
          world.goal = { x: ng.x, y: ng.y };
        }
      }
    } else {
      world.goalHold = Math.max(0, world.goalHold - DT * 1.5);
    }

    world.t += DT;
    if (Math.round(world.t / DT) % 3 === 0) {
      world.trailObj.push([world.px, world.py]);
      if (world.trailObj.length > 75) world.trailObj.shift();
      world.trailAgent.push([world.qx, world.qy]);
      if (world.trailAgent.length > 55) world.trailAgent.shift();
    }

    return { crashed, scored, fn, nx, ny, aqx, aqy, apx, apy };
  }

  // =========================================================================
  // Dynamics Model (Online RLS + Mild Ridge Shrinkage to Prevent Fake Springs)
  // =========================================================================
  function diagMat(n, val) {
    const out = new Array(n * n).fill(0);
    for (let i = 0; i < n; i++) out[i * n + i] = val;
    return out;
  }

  function createDynamicsModel(id) {
    return {
      id,
      B: [1, 0, 0, 1],
      M: [1, 0, 0, 1],
      mu: 2.8,
      w0: [0, 0],
      Wp: [0, 0, 0, 0],
      PB: [1.5, 0, 0, 1.5],
      PM: [3.0, 0, 0, 3.0],
      PfreeX: diagMat(4, 1.4),
      PfreeY: diagMat(4, 1.4),
      contactSamples: 0,
      motionSamples: 0,
      maturity: 0,
      errEff: 0.4,
      errObjFree: 0.4,
      errObjContact: 0.4,
      color: '#64748b',
      activeTime: 0,
    };
  }

  function predictEffector(m, ux, uy, vqx, vqy, fn, nx, ny) {
    const bu = mat2Vec(m.B, ux * AGENT_GAIN, uy * AGENT_GAIN);
    return [
      bu[0] - AGENT_DRAG * vqx - 0.25 * fn * nx,
      bu[1] - AGENT_DRAG * vqy - 0.25 * fn * ny,
    ];
  }

  function predictObject(m, px, py, vpx, vpy, fn, nx, ny) {
    const mf = mat2Vec(m.M, fn * nx, fn * ny);
    const wp = mat2Vec(m.Wp, px, py);
    return [
      mf[0] - m.mu * vpx + m.w0[0] + wp[0],
      mf[1] - m.mu * vpy + m.w0[1] + wp[1],
    ];
  }

  function huber(e, d) { const ae = Math.abs(e); return ae <= d ? e : Math.sign(e) * d; }
  function huberLoss(e, d) { const ae = Math.abs(e); return ae <= d ? 0.5 * ae * ae : d * (ae - 0.5 * d); }

  function rlsUpdate(theta, P, phi, yErr, lambda, gainScale, maxP) {
    const n = phi.length;
    const Pphi = new Array(n).fill(0);
    let denom = lambda;
    for (let i = 0; i < n; i++) {
      let s = 0;
      for (let j = 0; j < n; j++) s += P[i * n + j] * phi[j];
      Pphi[i] = s;
      denom += phi[i] * s;
    }
    if (denom < 1e-8) return;
    const invDenom = 1 / denom;
    for (let i = 0; i < n; i++) theta[i] += gainScale * Pphi[i] * invDenom * yErr;
    const invLam = 1 / Math.max(0.8, lambda);
    const blend = clamp(gainScale, 0, 1);
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < n; j++) {
        const pNew = (P[i * n + j] - Pphi[i] * Pphi[j] * invDenom) * invLam;
        P[i * n + j] = (1 - blend) * P[i * n + j] + blend * pNew;
      }
      P[i * n + i] = clamp(P[i * n + i], 0.015, maxP);
    }
  }

  function updateModel(model, obs, opts) {
    const { ux, uy, vqx, vqy, px, py, vpx, vpy, fn, nx, ny, aqx, aqy, apx, apy } = obs;
    const { gainScale, lambdaEff, lambdaObj, ridgeFree } = opts;
    if (gainScale <= 1e-4) return;

    if (Math.hypot(ux, uy) > 0.08) {
      const pq = predictEffector(model, ux, uy, vqx, vqy, fn, nx, ny);
      const ex = huber(aqx - pq[0], 4.5);
      const ey = huber(aqy - pq[1], 4.5);
      const phiB = [ux * AGENT_GAIN, uy * AGENT_GAIN];
      const r0 = [model.B[0], model.B[1]];
      const r1 = [model.B[2], model.B[3]];
      const PBc = model.PB.slice();
      rlsUpdate(r0, model.PB, phiB, ex, lambdaEff, gainScale, 3.0);
      rlsUpdate(r1, PBc, phiB, ey, lambdaEff, gainScale, 3.0);
      model.B = [
        clamp(r0[0], -1.8, 1.8), clamp(r0[1], -1.8, 1.8),
        clamp(r1[0], -1.8, 1.8), clamp(r1[1], -1.8, 1.8),
      ];
    }

    const pp = predictObject(model, px, py, vpx, vpy, fn, nx, ny);
    const epx = huber(apx - pp[0], 5.0);
    const epy = huber(apy - pp[1], 5.0);

    if (fn < 0.05) {
      // Only update friction mu when box is actually moving; update w0/Wp with gentle ridge shrinkage
      // so collinear stationary observations never hallucinate fake springs (e.g. w0 + Wp*p = 0)!
      const speed = Math.hypot(vpx, vpy);
      const tx = [model.mu, model.w0[0], model.Wp[0], model.Wp[1]];
      const ty = [model.mu, model.w0[1], model.Wp[2], model.Wp[3]];
      rlsUpdate(tx, model.PfreeX, [-vpx, 1, px, py], epx, lambdaObj, gainScale, 3.0);
      rlsUpdate(ty, model.PfreeY, [-vpy, 1, px, py], epy, lambdaObj, gainScale, 3.0);

      // Keep mu stable when box is nearly stationary
      if (speed > 0.10) {
        model.mu = clamp(0.5 * (tx[0] + ty[0]), 0.15, 6.0);
      }
      // Gentle ridge regularization on w0 & Wp prevents hallucinated canceling springs on local patches
      const shrink = 1 - (ridgeFree || 0.004) * gainScale;
      model.w0 = [clamp(tx[1] * shrink, -4.5, 4.5), clamp(ty[1] * shrink, -4.5, 4.5)];
      model.Wp = [
        clamp(tx[2] * shrink, -3.5, 3.5), clamp(tx[3] * shrink, -3.5, 3.5),
        clamp(ty[2] * shrink, -3.5, 3.5), clamp(ty[3] * shrink, -3.5, 3.5),
      ];
      model.motionSamples += gainScale;
    } else if (fn >= 0.35) {
      const phiM = [fn * nx, fn * ny];
      const r0 = [model.M[0], model.M[1]];
      const r1 = [model.M[2], model.M[3]];
      const PMc = model.PM.slice();
      rlsUpdate(r0, model.PM, phiM, epx, Math.min(0.992, lambdaObj + 0.01), gainScale, 5.0);
      rlsUpdate(r1, PMc, phiM, epy, Math.min(0.992, lambdaObj + 0.01), gainScale, 5.0);
      model.M = [
        clamp(r0[0], -1.8, 1.8), clamp(r0[1], -1.8, 1.8),
        clamp(r1[0], -1.8, 1.8), clamp(r1[1], -1.8, 1.8),
      ];
      model.contactSamples += gainScale;
    }
  }

  function blendModels(models, weights) {
    const out = { B: [0, 0, 0, 0], M: [0, 0, 0, 0], mu: 0, w0: [0, 0], Wp: [0, 0, 0, 0] };
    let wSum = 0;
    for (let i = 0; i < models.length; i++) {
      const w = weights[i];
      if (w <= 1e-6) continue;
      wSum += w;
      const m = models[i];
      for (let k = 0; k < 4; k++) {
        out.B[k] += w * m.B[k]; out.M[k] += w * m.M[k]; out.Wp[k] += w * m.Wp[k];
      }
      out.mu += w * m.mu; out.w0[0] += w * m.w0[0]; out.w0[1] += w * m.w0[1];
    }
    if (wSum > 1e-6) {
      for (let k = 0; k < 4; k++) { out.B[k] /= wSum; out.M[k] /= wSum; out.Wp[k] /= wSum; }
      out.mu /= wSum; out.w0[0] /= wSum; out.w0[1] /= wSum;
    } else {
      out.B = [1, 0, 0, 1]; out.M = [1, 0, 0, 1]; out.mu = 2.8;
    }
    return out;
  }

  // =========================================================================
  // Shared Model-Based Planner (with Escalating Anti-Jitter Boredom Escape!)
  // =========================================================================
  function computeDetourSubgoal(px, py, gx, gy, hazards, safetyPad) {
    const dx = gx - px, dy = gy - py;
    const dist = Math.hypot(dx, dy);
    if (dist < 0.25) return [gx, gy];
    const ux = dx / dist, uy = dy / dist;

    let worstH = null, worstProj = 1e9;
    for (const h of hazards) {
      const hx = h.x - px, hy = h.y - py;
      const proj = hx * ux + hy * uy;
      if (proj <= 0.05 || proj >= dist - 0.05) continue;
      if (Math.abs(hx * (-uy) + hy * ux) < h.r + R_OBJ + safetyPad + 0.13 && proj < worstProj) {
        worstProj = proj; worstH = h;
      }
    }
    if (!worstH) return [gx, gy];

    const clearR = worstH.r + R_OBJ + safetyPad + 0.28;
    const tx1 = worstH.x - uy * clearR, ty1 = worstH.y + ux * clearR;
    const tx2 = worstH.x + uy * clearR, ty2 = worstH.y - ux * clearR;
    const score = (tx, ty) => {
      let s = Math.hypot(tx - px, ty - py) + Math.hypot(gx - tx, gy - ty);
      if (Math.abs(tx) > ARENA_X - 0.28 || Math.abs(ty) > ARENA_Y - 0.25) s += 3.0;
      for (const h of hazards) {
        if (h !== worstH && Math.hypot(tx - h.x, ty - h.y) < h.r + R_OBJ + 0.16) s += 4.0;
      }
      return s;
    };
    return score(tx1, ty1) <= score(tx2, ty2) ? [tx1, ty1] : [tx2, ty2];
  }

  // drives = { surprise, boredom, effErr, stagX, stagY, escapeHeading }
  function planManipulationAction(world, model, drives, plannerState, t) {
    const { px, py, vpx, vpy, qx, qy, vqx, vqy, goal, hazards } = world;
    const surprise = drives.surprise || 0;
    const boredom = drives.boredom || 0;
    const effErr = drives.effErr || 0;
    const stagX = drives.stagX !== undefined ? drives.stagX : px;
    const stagY = drives.stagY !== undefined ? drives.stagY : py;

    // Caution margin expands with surprise, relaxes smoothly as boredom escalates to break pinches
    const safetyPad = clamp(0.055 + 0.08 * surprise - 0.04 * boredom, 0.02, 0.14);

    let bestF = plannerState.bestF || [0, 0];
    let bestTraj = plannerState.bestTraj || null;
    plannerState.mpcTick = (plannerState.mpcTick || 0) + 1;

    if (plannerState.mpcTick % 3 === 1 || !plannerState.bestF) {
      const [subGx, subGy] = computeDetourSubgoal(px, py, goal.x, goal.y, hazards, safetyPad);
      const isFinalLeg = Math.hypot(subGx - goal.x, subGy - goal.y) < 0.05;

      const H = 15, hDt = DT * 2.5;
      const candidates = [[0, 0]];
      for (let d = 0; d < 12; d++) {
        const ang = (d / 12) * Math.PI * 2;
        const ca = Math.cos(ang), sa = Math.sin(ang);
        candidates.push([ca * 3.5, sa * 3.5], [ca * 8.0, sa * 8.0]);
      }
      const gdx = subGx - px, gdy = subGy - py, gDist = Math.hypot(gdx, gdy);
      if (gDist > 1e-4) {
        const gx = gdx / gDist, gy = gdy / gDist;
        candidates.push([gx * 1.8, gy * 1.8], [gx * 5.0, gy * 5.0], [gx * 9.5, gy * 9.5]);
      }
      const curWx = model.w0[0] + model.Wp[0] * px + model.Wp[1] * py;
      const curWy = model.w0[1] + model.Wp[2] * px + model.Wp[3] * py;
      candidates.push([-curWx, -curWy]);
      if (gDist > 1e-4) candidates.push([(gdx / gDist) * 5.0 - curWx, (gdy / gDist) * 5.0 - curWy]);
      const vMag = Math.hypot(vpx, vpy);
      if (vMag > 0.12) {
        const bx = -vpx / vMag, by = -vpy / vMag;
        candidates.push([bx * 3.5, by * 3.5], [bx * 7.5, by * 7.5]);
      }

      // Escalating committed escape candidate when bored (points decisively toward open workspace!)
      if (boredom > 0.35) {
        const escAng = drives.escapeHeading || Math.atan2(-py, -px);
        const escMag = 6.5 + 4.5 * boredom;
        candidates.push([Math.cos(escAng) * escMag, Math.sin(escAng) * escMag]);
      }

      const wp0 = model.Wp[0], wp1 = model.Wp[1], wp2 = model.Wp[2], wp3 = model.Wp[3];
      const w0x = model.w0[0], w0y = model.w0[1], mu = model.mu, nHaz = hazards.length;

      // As boredom escalates, smoothly reduce reliance on potentially hallucinated w0/Wp in the rollout
      // AND shift priority from short-term goal toward decisive physical displacement!
      const driftTrust = boredom > 0.45 ? Math.max(0.25, 1.0 - (boredom - 0.45) * 1.35) : 1.0;
      const goalWeight = Math.max(0.15, 1.0 - 0.80 * boredom);

      let bestCost = 1e12, winFx = 0, winFy = 0;

      for (let c = 0; c < candidates.length; c++) {
        const fx = clamp(candidates[c][0], -11, 11);
        const fy = clamp(candidates[c][1], -11, 11);
        const candMag = Math.hypot(fx, fy);
        let sx = px, sy = py, svx = vpx, svy = vpy, cost = 0;

        for (let step = 0; step < H; step++) {
          const pg = step < 6 ? 1.0 : 0.0;
          const freeWx = driftTrust * (w0x + wp0 * sx + wp1 * sy);
          const freeWy = driftTrust * (w0y + wp2 * sx + wp3 * sy);
          svx += (fx * pg - mu * svx + freeWx) * hDt;
          svy += (fy * pg - mu * svy + freeWy) * hDt;
          sx += svx * hDt; sy += svy * hDt;

          if (sx > ARENA_X - R_OBJ - 0.06 || sx < -ARENA_X + R_OBJ + 0.06) cost += 8.0;
          if (sy > ARENA_Y - R_OBJ - 0.06 || sy < -ARENA_Y + R_OBJ + 0.06) cost += 8.0;

          for (let hi = 0; hi < nHaz; hi++) {
            const h = hazards[hi], hdx = sx - h.x, hdy = sy - h.y, hd2 = hdx * hdx + hdy * hdy;
            const safeR = h.r + R_OBJ + safetyPad;
            if (hd2 < safeR * safeR) {
              const hd = Math.sqrt(hd2), pen = (safeR - hd) / safeR;
              cost += 90.0 * pen * pen + (hd < h.r + R_OBJ * 0.85 ? 140.0 : 0);
            }
          }
          cost += goalWeight * Math.hypot(sx - subGx, sy - subGy) * (step === H - 1 ? 10.0 : 0.65);
        }

        if (isFinalLeg && boredom < 0.35 && Math.hypot(sx - goal.x, sy - goal.y) < 0.45) {
          cost += Math.hypot(svx, svy) * 2.2;
        }

        // Escalating Boredom Novelty / Escape Drive (quadratically stronger as boredom -> 1.0!)
        if (boredom > 0.15) {
          const bPow = boredom * (0.6 + 0.9 * boredom);
          const escapeDist = Math.hypot(sx - stagX, sy - stagY);
          const centerDist = Math.hypot(sx * 0.6, sy);
          cost -= 26.0 * bPow * escapeDist;
          cost += 7.5 * bPow * centerDist;
          if (candMag < 2.0) cost += 22.0 * bPow;
        }

        cost += (0.018 + 0.05 * surprise * (1 - boredom)) * candMag;

        if (cost < bestCost) {
          bestCost = cost;
          winFx = fx; winFy = fy;
        }
      }

      bestF = [winFx, winFy];
      bestTraj = [];
      let sx = px, sy = py, svx = vpx, svy = vpy;
      for (let step = 0; step < H; step++) {
        const pg = step < 6 ? 1.0 : 0.0;
        const freeWx = driftTrust * (w0x + wp0 * sx + wp1 * sy);
        const freeWy = driftTrust * (w0y + wp2 * sx + wp3 * sy);
        svx += (winFx * pg - mu * svx + freeWx) * hDt;
        svy += (winFy * pg - mu * svy + freeWy) * hDt;
        sx += svx * hDt; sy += svy * hDt;
        if (step % 2 === 0) bestTraj.push([sx, sy]);
      }
    }

    const fMag = Math.hypot(bestF[0], bestF[1]);
    let targetQx = qx, targetQy = qy, targetVqx = 0, targetVqy = 0;
    let desiredPushDir = [0, 0];

    if (fMag > 0.55) {
      const Minv = dampedInv2(model.M, 0.08);
      let nVec = mat2Vec(Minv, bestF[0], bestF[1]);
      const nLen = Math.hypot(nVec[0], nVec[1]);
      nVec = nLen < 1e-4 ? [bestF[0] / fMag, bestF[1] / fMag] : [nVec[0] / nLen, nVec[1] / nLen];

      // Anti-jitter probe discipline:
      // - When genuinely surprised (and NOT in a boredom escape!), gently alternate contact angle to identify M.
      // - When bored (> 0.35), COMMIT cleanly to one steady push angle (NO rapid back-and-forth bobbling!)
      //   so the robot finishes orbiting and drives firmly THROUGH the box!
      if (surprise > 0.25 && boredom < 0.35) {
        const probeAng = (Math.sin(t * 2.2) >= 0 ? 1 : -1) * 0.42 * surprise;
        const ca = Math.cos(probeAng), sa = Math.sin(probeAng);
        nVec = [ca * nVec[0] - sa * nVec[1], sa * nVec[0] + ca * nVec[1]];
      }

      desiredPushDir = nVec;

      const contactR = R_AGENT + R_OBJ;
      const stageX = px - nVec[0] * (contactR + 0.06);
      const stageY = py - nVec[1] * (contactR + 0.06);
      const relX = qx - px, relY = qy - py, relDist = Math.hypot(relX, relY);
      const alignDot = relDist > 1e-4 ? (relX * (-nVec[0]) + relY * (-nVec[1])) / relDist : -1;

      // Escalate alignment tolerance & push aggressiveness smoothly as boredom climbs!
      const alignThresh = clamp(0.76 - 0.16 * boredom, 0.58, 0.76);
      if (alignDot > alignThresh && relDist < contactR + 0.26) {
        const pushSpeed = clamp(0.30 + 0.085 * fMag * (1 - 0.20 * surprise + 0.55 * boredom), 0.28, 1.45);
        const pushDepth = clamp(0.035 + 0.008 * fMag + 0.03 * boredom, 0.035, 0.11);
        targetQx = px - nVec[0] * (contactR - pushDepth);
        targetQy = py - nVec[1] * (contactR - pushDepth);
        targetVqx = vpx + nVec[0] * pushSpeed;
        targetVqy = vpy + nVec[1] * pushSpeed;
      } else if (alignDot < alignThresh) {
        const orbitR = contactR + 0.15;
        const curAng = Math.atan2(relY, relX);
        const desAng = Math.atan2(-nVec[1], -nVec[0]);
        let diff = desAng - curAng;
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;
        const stepAng = curAng + clamp(diff, -0.95, 0.95);
        targetQx = px + Math.cos(stepAng) * orbitR;
        targetQy = py + Math.sin(stepAng) * orbitR;
        targetVqx = vpx; targetVqy = vpy;
      } else {
        targetQx = stageX; targetQy = stageY;
        targetVqx = vpx; targetVqy = vpy;
      }
    } else {
      const rx = qx - px, ry = qy - py, rd = Math.hypot(rx, ry) || 1;
      targetQx = px + (rx / rd) * (R_AGENT + R_OBJ + 0.18);
      targetQy = py + (ry / rd) * (R_AGENT + R_OBJ + 0.18);
    }

    targetQx = clamp(targetQx, -ARENA_X + R_AGENT + 0.02, ARENA_X - R_AGENT - 0.02);
    targetQy = clamp(targetQy, -ARENA_Y + R_AGENT + 0.02, ARENA_Y - R_AGENT - 0.02);

    const desAqx = 28.0 * (targetQx - qx) + 5.5 * (targetVqx - vqx);
    const desAqy = 28.0 * (targetQy - qy) + 5.5 * (targetVqy - vqy);
    const rhsX = desAqx + AGENT_DRAG * vqx;
    const rhsY = desAqy + AGENT_DRAG * vqy;
    const Binv = dampedInv2(model.B, 0.10);
    let ux = (Binv[0] * rhsX + Binv[1] * rhsY) / AGENT_GAIN;
    let uy = (Binv[2] * rhsX + Binv[3] * rhsY) / AGENT_GAIN;

    // Targeted effector micro-probe ONLY when effector prediction error is actually elevated!
    // (Stops pointless hovering jitter when B is already known perfectly!)
    if (effErr > 0.35) {
      const amp = clamp(0.40 * Math.min(1, effErr), 0, 0.42);
      ux += amp * Math.sin(t * 17.3);
      uy += amp * Math.cos(t * 13.1);
    }

    const uNorm = Math.hypot(ux, uy);
    if (uNorm > 1) { ux /= uNorm; uy /= uNorm; }

    plannerState.bestF = bestF;
    plannerState.bestTraj = bestTraj;
    plannerState.desiredPushDir = desiredPushDir;
    return [ux, uy];
  }

  // =========================================================================
  // Agent 1: Single Continuous Learner (Baseline)
  // =========================================================================
  function createSingleFastAgent(opts) {
    const o = Object.assign({ lambdaEff: 0.94, lambdaObj: 0.96, dither: 0.05 }, opts);
    const model = createDynamicsModel(0);
    const plannerState = {};
    let stepCount = 0;
    return {
      name: 'Forgetful Robot (Single RLS)',
      type: 'single',
      model,
      plannerState,
      act(world) {
        stepCount++;
        const u = planManipulationAction(world, model, { surprise: 0, boredom: 0, effErr: 0 }, plannerState, world.t);
        return [
          clamp(u[0] + o.dither * Math.sin(stepCount * 0.41), -1, 1),
          clamp(u[1] + o.dither * Math.cos(stepCount * 0.29), -1, 1),
        ];
      },
      observe(obs) {
        updateModel(model, obs, { gainScale: 1.0, lambdaEff: o.lambdaEff, lambdaObj: o.lambdaObj, ridgeFree: 0.004 });
      },
      getActiveModel() { return model; },
      getTelemetry() {
        return { surprise: 0, boredom: 0, reconsolidating: false, activeIdx: 0, archiveSize: 1, responsibilities: [1], models: [model], recalls: 0, spawns: 0, escapes: 0, reconsolidations: 0 };
      },
    };
  }

  // =========================================================================
  // Agent 2: Soft Surprise + True Boredom + Reconsolidation (Demo 03)
  // Also supports mode: 'demo02' (legacy boredom suppressed by surprise) for direct A/B comparison!
  // =========================================================================
  const SLOT_COLORS = ['#3b82f6', '#f59e0b', '#a855f7', '#06b6d4', '#ec4899', '#10b981'];

  function createSoftMosaicAgent(opts) {
    const o = Object.assign({
      maxArchive: 6,
      beta: 3.2,
      surpriseTau: 1.05,
      surpriseSlope: 2.4,
      spawnThreshold: 0.72,
      spawnHoldTime: 1.05,
      lambdaEff: 0.93,
      lambdaObj: 0.955,
      mode: 'demo03', // 'demo03' (true boredom + reconsolidation) | 'demo02' (legacy)
    }, opts);

    const first = createDynamicsModel(0);
    first.color = SLOT_COLORS[0];
    const archive = [first];
    let responsibilities = [1.0];
    let activeIdx = 0;
    let prevTopIdx = 0;
    let surprise = 0;
    let boredom = 0;
    let stagX = -0.58, stagY = 0.0;
    let stagInit = false;
    let wasBored = false;
    let escapeHeading = Math.PI * 0.35;
    let boredHoldTime = 0;
    let escapes = 0;
    let reconsolidations = 0;
    let reconsolidatingNow = false;
    let highSurpriseTimer = 0;
    let recalls = 0;
    let spawns = 0;
    let lastRecallFlash = 0;
    let lastReconFlash = 0;
    const plannerState = {};
    let blended = blendModels(archive, responsibilities);

    const modelScoreError = (m) => 0.45 * m.errEff + 0.42 * m.errObjFree + 0.85 * m.errObjContact;
    const modelDistance = (a, b) => {
      let d = 0;
      for (let i = 0; i < 4; i++) {
        d += Math.abs(a.B[i] - b.B[i]) * 1.2 + Math.abs(a.M[i] - b.M[i]) * 1.1 + Math.abs(a.Wp[i] - b.Wp[i]) * 0.45;
      }
      return d + Math.abs(a.mu - b.mu) * 0.45 + Math.hypot(a.w0[0] - b.w0[0], a.w0[1] - b.w0[1]) * 0.45;
    };

    return {
      name: o.mode === 'demo03' ? 'Demo 03 (True Boredom + Reconsolidation)' : 'Demo 02 (Legacy Boredom)',
      type: 'mosaic',
      archive,
      plannerState,
      act(world) {
        lastRecallFlash = Math.max(0, lastRecallFlash - DT * 2.0);
        lastReconFlash = Math.max(0, lastReconFlash - DT * 1.5);
        blended = blendModels(archive, responsibilities);
        const topEffErr = archive[activeIdx] ? archive[activeIdx].errEff : 0;
        const drives = o.mode === 'demo03'
          ? { surprise, boredom, effErr: topEffErr, stagX, stagY, escapeHeading }
          : { surprise, boredom, effErr: surprise > 0.16 ? 1.0 : 0, stagX, stagY, escapeHeading };
        return planManipulationAction(world, blended, drives, plannerState, world.t);
      },
      observe(obs) {
        const { ux, uy, vqx, vqy, px, py, vpx, vpy, fn, nx, ny, aqx, aqy, apx, apy, goalHold, scored } = obs;
        const uMag = Math.hypot(ux, uy);
        const isContact = fn >= 0.35;
        const isFree = fn < 0.05;

        // 1. Score all archived models
        for (const m of archive) {
          if (uMag > 0.08) {
            const pq = predictEffector(m, ux, uy, vqx, vqy, fn, nx, ny);
            m.errEff = 0.90 * m.errEff + 0.10 * huberLoss(Math.hypot(aqx - pq[0], aqy - pq[1]), 1.8);
          }
          const pp = predictObject(m, px, py, vpx, vpy, fn, nx, ny);
          const ep = Math.hypot(apx - pp[0], apy - pp[1]);
          if (isContact) m.errObjContact = 0.74 * m.errObjContact + 0.26 * huberLoss(ep, 2.4);
          else if (isFree) m.errObjFree = 0.92 * m.errObjFree + 0.08 * huberLoss(ep, 1.6);
        }

        // 2. Soft responsibility weights
        let minErr = 1e9, topIdx = 0;
        const rawErrs = archive.map((m, i) => {
          const e = modelScoreError(m);
          if (e < minErr) { minErr = e; topIdx = i; }
          return e;
        });

        let sumExp = 0;
        const logits = rawErrs.map((e) => {
          const v = Math.exp(-o.beta * (e - minErr));
          sumExp += v;
          return v;
        });
        responsibilities = logits.map((v) => v / Math.max(1e-9, sumExp));
        activeIdx = topIdx;

        if (topIdx !== prevTopIdx && responsibilities[topIdx] > 0.65 && archive[topIdx].maturity > 0.45) {
          recalls += 1; lastRecallFlash = 1.0;
        }
        if (responsibilities[topIdx] > 0.65) prevTopIdx = topIdx;

        // 3. Soft Continuous Surprise Signal S(t)
        const instantSurprise = 1 / (1 + Math.exp(-o.surpriseSlope * (minErr - o.surpriseTau)));
        surprise = 0.92 * surprise + 0.08 * instantSurprise;

        // 4. TRUE BOREDOM SIGNAL B(t) — Measured strictly on real physical displacement / progress!
        //    In Demo 03, static surprise CANNOT suppress boredom when the box isn't moving!
        if (!stagInit) { stagX = px; stagY = py; stagInit = true; }
        const disp = Math.hypot(px - stagX, py - stagY);
        const objSpeed = Math.hypot(vpx, vpy);
        const inGoal = (goalHold || 0) > 0.02;
        reconsolidatingNow = false;

        if (o.mode === 'demo03') {
          if (scored) {
            boredom = 0;
            stagX = px; stagY = py;
            wasBored = false;
            boredHoldTime = 0;
          } else if (wasBored) {
            boredHoldTime += DT;
            if (disp >= 0.48) {
              // Real physical escape achieved!
              escapes += 1;
              wasBored = false;
              boredHoldTime = 0;
              stagX = px; stagY = py;
              boredom = Math.max(0, boredom - 0.35);
            } else {
              // Escalate boredom smoothly up to 100% until the box actually breaks free!
              boredom = Math.min(1.0, boredom + DT * 0.22);
              // Every 1.8s still stuck, rotate escape angle slightly so it tries a fresh open direction
              if (Math.floor(boredHoldTime / 1.8) !== Math.floor((boredHoldTime - DT) / 1.8)) {
                escapeHeading += 0.95;
              }
            }
          } else if (disp < 0.20 && objSpeed < 0.22 && !inGoal) {
            // Box is physically stagnant -> Boredom climbs REGARDLESS of Surprise (no jitter reward-hacking!)
            boredom = Math.min(1.0, boredom + DT * 0.32);
            if (boredom >= 0.55) {
              wasBored = true;
              boredHoldTime = 0;
              // Aim escape toward open arena center away from current corner
              escapeHeading = Math.atan2(-py * 1.2, -px * 0.6);
            }
          } else if (disp >= 0.28) {
            boredom = Math.max(0, boredom - DT * 0.65);
            stagX = 0.85 * stagX + 0.15 * px;
            stagY = 0.85 * stagY + 0.15 * py;
          } else {
            stagX = 0.985 * stagX + 0.015 * px;
            stagY = 0.985 * stagY + 0.015 * py;
            boredom = Math.max(0, boredom - DT * 0.18);
          }

          // === MEMORY RECONSOLIDATION (Boredom + Surprise = Stale Locked Memory!) ===
          // If the robot is BOTH stuck/bored AND confused (> 25% surprise) on a locked memory,
          // thaw its maturity and relax hallucinated spatial forces (w0, Wp -> 0) & extreme mu
          // so real motion cleanly re-identifies true dynamics instead of fitting collinear springs!
          const topMod = archive[topIdx];
          if (boredom > 0.45 && surprise > 0.25 && topMod) {
            reconsolidatingNow = true;
            if (lastReconFlash < 0.05) reconsolidations += 1;
            lastReconFlash = 1.0;
            topMod.maturity = Math.max(0.15, topMod.maturity - DT * 0.90);
            const relax = 1 - DT * 2.2;
            topMod.w0[0] *= relax;
            topMod.w0[1] *= relax;
            for (let k = 0; k < 4; k++) topMod.Wp[k] *= relax;
            topMod.mu = topMod.mu + (2.8 - topMod.mu) * (DT * 1.4);
          }
        } else {
          // Legacy Demo 02 behavior (for direct A/B comparison on the Limbo Jitter Trap!)
          const lowInfo = surprise < 0.28 && (!isContact || objSpeed < 0.18);
          if (scored) { boredom = 0; stagX = px; stagY = py; wasBored = false; }
          else if (wasBored) {
            if (disp >= 0.50 || surprise > 0.50) { if (disp >= 0.50) escapes += 1; wasBored = false; stagX = px; stagY = py; }
            else boredom = Math.min(1.0, boredom + DT * 0.12);
          } else if (disp < 0.20 && lowInfo && !inGoal) {
            boredom = Math.min(1.0, boredom + DT * 0.30);
            if (boredom >= 0.65) wasBored = true;
          } else if (disp >= 0.26 || surprise > 0.45) {
            boredom = Math.max(0, boredom - DT * 0.60);
            stagX = 0.85 * stagX + 0.15 * px; stagY = 0.85 * stagY + 0.15 * py;
          } else {
            stagX = 0.985 * stagX + 0.015 * px; stagY = 0.985 * stagY + 0.015 * py;
            boredom = Math.max(0, boredom - DT * 0.20);
          }
        }

        // 5. Spawn new specialist only on sustained SURPRISE
        if (surprise > o.spawnThreshold && archive[topIdx].maturity > 0.40) {
          highSurpriseTimer += DT;
        } else {
          highSurpriseTimer = Math.max(0, highSurpriseTimer - DT * 2.5);
        }

        if (highSurpriseTimer >= o.spawnHoldTime) {
          highSurpriseTimer = 0;
          const imm = archive.findIndex((m) => m.maturity < 0.35);
          if (imm >= 0) {
            const fresh = createDynamicsModel(archive[imm].id);
            fresh.color = archive[imm].color;
            fresh.errEff = fresh.errObjFree = fresh.errObjContact = 0.25;
            archive[imm] = fresh;
            activeIdx = imm;
          } else if (archive.length < o.maxArchive) {
            const nid = archive.length;
            const fresh = createDynamicsModel(nid);
            fresh.color = SLOT_COLORS[nid % SLOT_COLORS.length];
            fresh.errEff = fresh.errObjFree = fresh.errObjContact = 0.25;
            archive.push(fresh);
            responsibilities.push(0.5);
            activeIdx = prevTopIdx = nid;
            spawns += 1;
          } else {
            let victim = 0, minUse = 1e12;
            for (let i = 0; i < archive.length; i++) {
              if (i !== topIdx && archive[i].activeTime < minUse) {
                minUse = archive[i].activeTime; victim = i;
              }
            }
            const fresh = createDynamicsModel(archive[victim].id);
            fresh.color = archive[victim].color;
            fresh.errEff = fresh.errObjFree = fresh.errObjContact = 0.25;
            archive[victim] = fresh;
            activeIdx = prevTopIdx = victim;
            spawns += 1;
          }
          responsibilities = archive.map((_, i) => (i === activeIdx ? 0.85 : 0.15 / Math.max(1, archive.length - 1)));
        }

        // 6. Plasticity-gated learning + consolidation
        for (let i = 0; i < archive.length; i++) {
          const m = archive[i];
          const r = responsibilities[i];
          if (r > 0.45) m.activeTime += DT;

          const thawBoost = (i === topIdx && reconsolidatingNow) ? 0.75 : 0;
          const plasticity = r * clamp((1 - 0.96 * m.maturity) + thawBoost + 0.12 * surprise * (1 - m.maturity), 0.015, 1.0);
          if (r > 0.15) {
            updateModel(m, obs, {
              gainScale: plasticity,
              lambdaEff: o.lambdaEff,
              lambdaObj: o.lambdaObj,
              ridgeFree: o.mode === 'demo03' ? 0.005 : 0.0,
            });
          }

          if (r > 0.55 && rawErrs[i] < 0.42 && m.contactSamples > 14 && m.motionSamples > 60 && !reconsolidatingNow) {
            m.maturity = Math.min(1.0, m.maturity + DT * 0.28);
          }
        }

        // Deduplicate
        if (archive.length > 1) {
          for (let i = archive.length - 1; i >= 1; i--) {
            if (archive[i].maturity < 0.78 && archive[i].contactSamples > 14) {
              for (let j = 0; j < archive.length; j++) {
                if (i !== j && archive[j].maturity > 0.50 && modelDistance(archive[i], archive[j]) < 0.90) {
                  archive.splice(i, 1);
                  responsibilities.splice(i, 1);
                  const s = responsibilities.reduce((a, b) => a + b, 0) || 1;
                  responsibilities = responsibilities.map((v) => v / s);
                  if (activeIdx >= archive.length) activeIdx = j < i ? j : j - 1;
                  break;
                }
              }
            }
          }
        }
      },
      getActiveModel() { return blended; },
      getTelemetry() {
        return {
          surprise,
          boredom,
          reconsolidating: reconsolidatingNow,
          activeIdx,
          archiveSize: archive.length,
          responsibilities: responsibilities.slice(),
          models: archive,
          recalls,
          spawns,
          escapes,
          reconsolidations,
          lastRecallFlash,
          lastReconFlash,
        };
      },
    };
  }

  function describeLearnedModel(m) {
    if (m.contactSamples < 5 && m.motionSamples < 25) return 'Probing...';
    const tags = [];
    if (m.B[0] + m.B[3] < -0.5) tags.push('Flip B');
    const skewDeg = Math.round((Math.atan2(m.M[2], m.M[0]) * 180) / Math.PI);
    if (Math.abs(skewDeg) >= 20) tags.push(`Skew ${skewDeg > 0 ? '+' : ''}${skewDeg}°`);
    const kEst = -0.5 * (m.Wp[0] + m.Wp[3]);
    if (kEst > 0.45) tags.push(`Spring ${kEst.toFixed(1)}`);
    if (m.mu < 1.2) tags.push(`Ice μ=${m.mu.toFixed(1)}`);
    return tags.length ? tags.join(' · ') : `Normal μ=${m.mu.toFixed(1)}`;
  }

  function getDefaultCurriculum() {
    return [
      { regimeIdx: 0, duration: 15, phase: 'Learn: Normal' },
      { regimeIdx: 1, duration: 18, phase: 'Learn: Crooked Wheels (+68°)' },
      { regimeIdx: 2, duration: 18, phase: 'Learn: Bungee Spring' },
      { regimeIdx: 3, duration: 18, phase: 'Learn: Ice + Drift' },
      { regimeIdx: 4, duration: 18, phase: 'Learn: Reversed Controls' },
      { regimeIdx: 1, duration: 15, phase: 'Recall: Crooked Wheels (+68°)' },
      { regimeIdx: 3, duration: 15, phase: 'Recall: Ice + Drift' },
      { regimeIdx: 2, duration: 15, phase: 'Recall: Bungee Spring' },
      { regimeIdx: 4, duration: 15, phase: 'Recall: Reversed Controls' },
      { regimeIdx: 0, duration: 13, phase: 'Recall: Normal' },
    ];
  }

  const API = {
    DT, ARENA_X, ARENA_Y, OBJ_LIM_X, OBJ_LIM_Y, R_AGENT, R_OBJ, R_GOAL, R_HAZARD,
    makeRegimes, createRng, createTaskStream, createWorld, applyCornerTrap, applyLimboJitterTrap, stepWorld,
    createSingleFastAgent, createSoftMosaicAgent, describeLearnedModel, getDefaultCurriculum,
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = API;
  } else {
    global.ManipSim3 = API;
  }
})(typeof window !== 'undefined' ? window : globalThis);
