// 2D Manipulation Sandbox: Dynamics Learning, Soft Surprise Modulation & Memory Recall
// Shared simulation engine used by both the interactive HTML demo and Node verification script.

(function (global) {
  'use strict';

  const DT = 1 / 60;
  const ARENA_X = 1.5;
  const ARENA_Y = 1.0;
  const R_AGENT = 0.095;
  const R_OBJ = 0.125;
  const R_GOAL = 0.21;
  const R_HAZARD = 0.17;
  const AGENT_GAIN = 14.0;
  const AGENT_DRAG = 5.5;
  const CONTACT_K = 165.0;
  const CONTACT_C = 14.0;
  const CONTACT_MAX = 16.0;
  const GOAL_HOLD_TIME = 0.38; // seconds object must stay inside goal to score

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
        short: 'Normal',
        color: '#3b82f6',
        desc: 'Direct contact push, medium friction. Push straight from behind.',
        B: [1, 0, 0, 1],
        M: [1, 0, 0, 1],
        mu: 3.2,
        w0: [0, 0],
        Wp: [0, 0, 0, 0],
        anchor: null,
      },
      {
        id: 'skew',
        name: 'Skew Pivot',
        short: 'Skew +68°',
        color: '#f59e0b',
        desc: 'Unbalanced object veers 68° CCW when pushed. Must orbit & push from the flank.',
        B: [1, 0, 0, 1],
        M: rot2(68),
        mu: 3.0,
        w0: [0, 0],
        Wp: [0, 0, 0, 0],
        anchor: null,
      },
      {
        id: 'bungee',
        name: 'Bungee Spring',
        short: 'Bungee',
        color: '#a855f7',
        desc: 'Elastic tether pulls object toward anchor (-0.95, 0.45). Must over-push & arc against pull.',
        B: [1, 0, 0, 1],
        M: [1.05, 0, 0, 1.05],
        mu: 2.6,
        w0: [-0.95 * 1.15, 0.45 * 1.15],
        Wp: [-1.15, 0, 0, -1.15],
        anchor: [-0.95, 0.45],
      },
      {
        id: 'ice',
        name: 'Ice + Drift',
        short: 'Ice',
        color: '#06b6d4',
        desc: 'Ultra-low friction + cross-drift. Hard pushes overshoot into hazards; requires soft taps & braking.',
        B: [1, 0, 0, 1],
        M: [1.1, 0, 0, 1.1],
        mu: 0.42,
        w0: [0.22, -0.20],
        Wp: [0, 0, 0, 0],
        anchor: null,
      },
      {
        id: 'flipped',
        name: 'Flipped + Skew',
        short: 'Flipped',
        color: '#ec4899',
        desc: 'Inverted gripper controls (B = -I) + clockwise -55° object skew.',
        B: [-1, 0, 0, -1],
        M: rot2(-55),
        mu: 2.9,
        w0: [0, 0],
        Wp: [0, 0, 0, 0],
        anchor: null,
      },
    ];
  }

  // Deterministic PRNG (Mulberry32)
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

  function randn(rng) {
    const u1 = Math.max(1e-9, rng());
    const u2 = rng();
    return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
  }

  function clamp(v, lo, hi) {
    return v < lo ? lo : v > hi ? hi : v;
  }

  function mat2Vec(M, x, y) {
    return [M[0] * x + M[1] * y, M[2] * x + M[3] * y];
  }

  // Damped pseudoinverse of 2x2 matrix M: M^T (M M^T + reg I)^-1
  function dampedInv2(M, reg) {
    const a = M[0], b = M[1], c = M[2], d = M[3];
    // S = M M^T + reg I
    const s00 = a * a + b * b + reg;
    const s01 = a * c + b * d;
    const s11 = c * c + d * d + reg;
    const det = s00 * s11 - s01 * s01;
    if (det < 1e-9) return [0, 0, 0, 0];
    const invDet = 1 / det;
    const i00 = s11 * invDet;
    const i01 = -s01 * invDet;
    const i11 = s00 * invDet;
    // M^T * S^-1
    return [
      a * i00 + c * i01,
      a * i01 + c * i11,
      b * i00 + d * i01,
      b * i01 + d * i11,
    ];
  }

  // Generate layout of hazards and target sequence shared between paired worlds
  function createTaskStream(seed) {
    const rng = createRng(seed);
    // Two high-penalty laser/fragile hazards flanking the central workspace:
    // clean channels exist when dynamics are known, but mis-angled pushes (Skew),
    // overshoots (Ice), or snap-backs (Bungee) drive straight into them!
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
          if (Math.hypot(gx - h.x, gy - h.y) < h.r + R_GOAL + 0.18) {
            clear = false;
            break;
          }
        }
        if (!clear) continue;
        const dist = Math.hypot(gx - avoidX, gy - avoidY);
        if (dist > bestScore) {
          bestScore = dist;
          best = { x: gx, y: gy };
        }
        if (dist > 1.15) return best;
      }
      return best;
    }

    return { hazards, nextGoal, rng };
  }

  // Create a single physics world instance
  function createWorld(hazards, initialGoal) {
    return {
      qx: -0.95, qy: 0.0, vqx: 0, vqy: 0,
      px: -0.58, py: 0.0, vpx: 0, vpy: 0,
      goal: { x: initialGoal.x, y: initialGoal.y },
      hazards: hazards.map((h) => ({ ...h })),
      goalHold: 0,
      goalsScored: 0,
      crashes: 0,
      crashCooldown: 0,
      crashFlash: 0,
      goalFlash: 0,
      contactActive: false,
      contactFn: 0,
      contactNx: 0,
      contactNy: 0,
      lastAq: [0, 0],
      lastAp: [0, 0],
      trailObj: [],
      trailAgent: [],
      gustTime: 0,
      gustObj: [0, 0],
      gustAg: [0, 0],
      t: 0,
    };
  }

  const OBJ_LIM_X = ARENA_X - 0.28;
  const OBJ_LIM_Y = ARENA_Y - 0.26;

  function stepWorld(world, regime, uCmd, gustObj, gustAg, nextGoalFn) {
    const ux = clamp(uCmd[0], -1, 1);
    const uy = clamp(uCmd[1], -1, 1);

    // Contact force between agent and object
    const dx = world.px - world.qx;
    const dy = world.py - world.qy;
    const dist = Math.hypot(dx, dy);
    const minDist = R_AGENT + R_OBJ;
    let fn = 0;
    let nx = 0;
    let ny = 0;

    if (dist < minDist && dist > 1e-6) {
      nx = dx / dist;
      ny = dy / dist;
      const overlap = minDist - dist;
      const vRel = (world.vqx - world.vpx) * nx + (world.vqy - world.vpy) * ny;
      fn = clamp(CONTACT_K * overlap + CONTACT_C * Math.max(0, vRel), 0, CONTACT_MAX);
    }

    world.contactActive = fn > 0.05;
    world.contactFn = fn;
    world.contactNx = nx;
    world.contactNy = ny;

    // Agent acceleration
    const bu = mat2Vec(regime.B, ux * AGENT_GAIN, uy * AGENT_GAIN);
    const aqx = bu[0] - AGENT_DRAG * world.vqx - 0.25 * fn * nx + gustAg[0];
    const aqy = bu[1] - AGENT_DRAG * world.vqy - 0.25 * fn * ny + gustAg[1];

    // Object acceleration
    const mf = mat2Vec(regime.M, fn * nx, fn * ny);
    const wp = mat2Vec(regime.Wp, world.px, world.py);
    const apx = mf[0] - regime.mu * world.vpx + regime.w0[0] + wp[0] + gustObj[0];
    const apy = mf[1] - regime.mu * world.vpy + regime.w0[1] + wp[1] + gustObj[1];

    world.lastAq = [aqx, aqy];
    world.lastAp = [apx, apy];

    // Integrate velocities and positions
    world.vqx += aqx * DT;
    world.vqy += aqy * DT;
    world.qx += world.vqx * DT;
    world.qy += world.vqy * DT;

    world.vpx += apx * DT;
    world.vpy += apy * DT;
    world.px += world.vpx * DT;
    world.py += world.vpy * DT;

    // Soft wall reflection (agent can reach slightly outside inner tabletop rail so object never wedges!)
    const wallBounce = (pos, vel, lim) => {
      if (pos > lim) return [lim, -Math.abs(vel) * 0.45];
      if (pos < -lim) return [-lim, Math.abs(vel) * 0.45];
      return [pos, vel];
    };
    [world.qx, world.vqx] = wallBounce(world.qx, world.vqx, ARENA_X - R_AGENT);
    [world.qy, world.vqy] = wallBounce(world.qy, world.vqy, ARENA_Y - R_AGENT);
    [world.px, world.vpx] = wallBounce(world.px, world.vpx, OBJ_LIM_X);
    [world.py, world.vpy] = wallBounce(world.py, world.vpy, OBJ_LIM_Y);

    // Prevent severe penetration while allowing crisp elastic contact overlap
    const dx2 = world.px - world.qx;
    const dy2 = world.py - world.qy;
    const d2 = Math.hypot(dx2, dy2);
    if (d2 < minDist * 0.72 && d2 > 1e-6) {
      const push = (minDist * 0.72 - d2) * 0.5;
      const cnx = dx2 / d2;
      const cny = dy2 / d2;
      world.px = clamp(world.px + cnx * push, -OBJ_LIM_X, OBJ_LIM_X);
      world.py = clamp(world.py + cny * push, -OBJ_LIM_Y, OBJ_LIM_Y);
      world.qx = clamp(world.qx - cnx * push, -ARENA_X + R_AGENT, ARENA_X - R_AGENT);
      world.qy = clamp(world.qy - cny * push, -ARENA_Y + R_AGENT, ARENA_Y - R_AGENT);
    }

    // Check high-penalty hazard collisions (object entering hazard)
    let crashed = false;
    world.crashCooldown = Math.max(0, world.crashCooldown - DT);
    world.crashFlash = Math.max(0, world.crashFlash - DT * 2.5);
    world.goalFlash = Math.max(0, world.goalFlash - DT * 2.5);

    for (const h of world.hazards) {
      const hd = Math.hypot(world.px - h.x, world.py - h.y);
      if (hd < h.r + R_OBJ * 0.72) {
        if (world.crashCooldown <= 0) {
          world.crashes += 1;
          world.crashCooldown = 0.7;
          world.crashFlash = 1.0;
          crashed = true;
        }
        // Bounce object cleanly back out of hazard
        const hnx = hd > 1e-5 ? (world.px - h.x) / hd : 1;
        const hny = hd > 1e-5 ? (world.py - h.y) / hd : 0;
        world.px = clamp(h.x + hnx * (h.r + R_OBJ * 0.95), -ARENA_X + R_OBJ, ARENA_X - R_OBJ);
        world.py = clamp(h.y + hny * (h.r + R_OBJ * 0.95), -ARENA_Y + R_OBJ, ARENA_Y - R_OBJ);
        world.vpx = hnx * 0.8;
        world.vpy = hny * 0.8;
      }
    }

    // Check goal capture
    let scored = false;
    const gd = Math.hypot(world.px - world.goal.x, world.py - world.goal.y);
    const speed = Math.hypot(world.vpx, world.vpy);
    if (gd < R_GOAL + 0.03 && speed < 1.35) {
      world.goalHold += DT;
      if (world.goalHold >= GOAL_HOLD_TIME) {
        world.goalsScored += 1;
        world.goalHold = 0;
        world.goalFlash = 1.0;
        scored = true;
        if (nextGoalFn) {
          const ng = nextGoalFn(world.px, world.py);
          world.goal = { x: ng.x, y: ng.y };
        }
      }
    } else {
      world.goalHold = Math.max(0, world.goalHold - DT * 1.5);
    }

    // Trails (sampled every 3 frames)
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
  // Dynamics Model Module (Linear-in-Parameters RLS with Huber Robustness)
  // =========================================================================
  function createDynamicsModel(id, initFrom) {
    // Effector B (2x2): a_q + AGENT_DRAG*v_q + 0.25*f_n*n = B * (AGENT_GAIN * u)
    // Object dynamics:
    //   a_px = M00*fx + M01*fy - mu*vpx + w0x + Wp00*px + Wp01*py
    //   a_py = M10*fx + M11*fy - mu*vpy + w0y + Wp10*px + Wp11*py
    const m = {
      id,
      B: initFrom ? initFrom.B.slice() : [1, 0, 0, 1],
      M: initFrom ? initFrom.M.slice() : [1, 0, 0, 1],
      mu: initFrom ? initFrom.mu : 2.8,
      w0: initFrom ? initFrom.w0.slice() : [0, 0],
      Wp: initFrom ? initFrom.Wp.slice() : [0, 0, 0, 0],
      // Separate inverse covariance matrices for clean decoupled conditioning
      // P_B (2x2 for effector), P_M (2x2 for contact), P_free (4x4 for [-v_axis, 1, px, py])
      PB: [1.5, 0, 0, 1.5],
      PM: [3.0, 0, 0, 3.0],
      PfreeX: diagMat(4, 2.0),
      PfreeY: diagMat(4, 2.0),
      // Statistics & maturity
      contactSamples: 0,
      motionSamples: 0,
      maturity: 0, // 0..1 (consolidated specialist when high)
      // Smoothed prediction errors for soft responsibility weighting
      errEff: 0.4,
      errObjFree: 0.4,
      errObjContact: 0.4,
      seenRegimeHint: '',
      color: '#64748b',
      activeTime: 0,
    };
    return m;
  }

  function diagMat(n, val) {
    const out = new Array(n * n).fill(0);
    for (let i = 0; i < n; i++) out[i * n + i] = val;
    return out;
  }

  function predictEffector(model, ux, uy, vqx, vqy, fn, nx, ny) {
    const bu = mat2Vec(model.B, ux * AGENT_GAIN, uy * AGENT_GAIN);
    return [
      bu[0] - AGENT_DRAG * vqx - 0.25 * fn * nx,
      bu[1] - AGENT_DRAG * vqy - 0.25 * fn * ny,
    ];
  }

  function predictObject(model, px, py, vpx, vpy, fn, nx, ny) {
    const mf = mat2Vec(model.M, fn * nx, fn * ny);
    const wp = mat2Vec(model.Wp, px, py);
    return [
      mf[0] - model.mu * vpx + model.w0[0] + wp[0],
      mf[1] - model.mu * vpy + model.w0[1] + wp[1],
    ];
  }

  function huber(e, delta) {
    const ae = Math.abs(e);
    return ae <= delta ? e : Math.sign(e) * delta;
  }

  function huberLoss(e, delta) {
    const ae = Math.abs(e);
    return ae <= delta ? 0.5 * ae * ae : delta * (ae - 0.5 * delta);
  }

  // Rank-1 RLS update for n-dim vector theta and n x n matrix P
  function rlsUpdate(theta, P, phi, yErr, lambda, gainScale, maxP) {
    const n = phi.length;
    // Pphi = P * phi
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
    for (let i = 0; i < n; i++) {
      theta[i] += gainScale * Pphi[i] * invDenom * yErr;
    }
    // Update P only in proportion to gainScale (so frozen models keep covariance)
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
    const {
      ux, uy, vqx, vqy, px, py, vpx, vpy, fn, nx, ny, aqx, aqy, apx, apy,
    } = obs;
    const gainScale = opts.gainScale;
    const lambdaEff = opts.lambdaEff;
    const lambdaObj = opts.lambdaObj;

    if (gainScale <= 1e-4) return;

    // 1. Update Effector B when control is excited
    const uMag = Math.hypot(ux, uy);
    if (uMag > 0.08) {
      const predQ = predictEffector(model, ux, uy, vqx, vqy, fn, nx, ny);
      const ex = huber(aqx - predQ[0], 4.5);
      const ey = huber(aqy - predQ[1], 4.5);
      const phiB = [ux * AGENT_GAIN, uy * AGENT_GAIN];
      const row0 = [model.B[0], model.B[1]];
      const row1 = [model.B[2], model.B[3]];
      // Share PB across both rows
      const PBcopy = model.PB.slice();
      rlsUpdate(row0, model.PB, phiB, ex, lambdaEff, gainScale, 3.0);
      rlsUpdate(row1, PBcopy, phiB, ey, lambdaEff, gainScale, 3.0);
      model.B[0] = clamp(row0[0], -1.8, 1.8);
      model.B[1] = clamp(row0[1], -1.8, 1.8);
      model.B[2] = clamp(row1[0], -1.8, 1.8);
      model.B[3] = clamp(row1[1], -1.8, 1.8);
    }

    // 2. Update Object dynamics:
    //    - When NOT in contact (fn < 0.05), cleanly update free dynamics (mu, w0, Wp)
    //    - When IN contact (fn >= 0.4), cleanly update contact transfer M (using current free prediction)
    const predP = predictObject(model, px, py, vpx, vpy, fn, nx, ny);
    const epx = huber(apx - predP[0], 5.0);
    const epy = huber(apy - predP[1], 5.0);

    if (fn < 0.05) {
      // Free motion: update mu, w0, Wp
      const thetaX = [model.mu, model.w0[0], model.Wp[0], model.Wp[1]];
      const thetaY = [model.mu, model.w0[1], model.Wp[2], model.Wp[3]];
      const phiX = [-vpx, 1, px, py];
      const phiY = [-vpy, 1, px, py];
      rlsUpdate(thetaX, model.PfreeX, phiX, epx, lambdaObj, gainScale, 4.0);
      rlsUpdate(thetaY, model.PfreeY, phiY, epy, lambdaObj, gainScale, 4.0);
      model.mu = clamp(0.5 * (thetaX[0] + thetaY[0]), 0.12, 6.0);
      model.w0[0] = clamp(thetaX[1], -4.5, 4.5);
      model.w0[1] = clamp(thetaY[1], -4.5, 4.5);
      model.Wp[0] = clamp(thetaX[2], -3.5, 3.5);
      model.Wp[1] = clamp(thetaX[3], -3.5, 3.5);
      model.Wp[2] = clamp(thetaY[2], -3.5, 3.5);
      model.Wp[3] = clamp(thetaY[3], -3.5, 3.5);
      model.motionSamples += gainScale;
    } else if (fn >= 0.35) {
      // Contact push: update M (2x2)
      const phiM = [fn * nx, fn * ny];
      const mRow0 = [model.M[0], model.M[1]];
      const mRow1 = [model.M[2], model.M[3]];
      const PMcopy = model.PM.slice();
      rlsUpdate(mRow0, model.PM, phiM, epx, Math.min(0.992, lambdaObj + 0.01), gainScale, 5.0);
      rlsUpdate(mRow1, PMcopy, phiM, epy, Math.min(0.992, lambdaObj + 0.01), gainScale, 5.0);
      model.M[0] = clamp(mRow0[0], -1.8, 1.8);
      model.M[1] = clamp(mRow0[1], -1.8, 1.8);
      model.M[2] = clamp(mRow1[0], -1.8, 1.8);
      model.M[3] = clamp(mRow1[1], -1.8, 1.8);
      model.contactSamples += gainScale;
    }
  }

  // Blend multiple dynamics models by soft responsibility weights
  function blendModels(models, weights) {
    const out = {
      B: [0, 0, 0, 0],
      M: [0, 0, 0, 0],
      mu: 0,
      w0: [0, 0],
      Wp: [0, 0, 0, 0],
    };
    let wSum = 0;
    for (let i = 0; i < models.length; i++) {
      const w = weights[i];
      if (w <= 1e-6) continue;
      wSum += w;
      const m = models[i];
      for (let k = 0; k < 4; k++) {
        out.B[k] += w * m.B[k];
        out.M[k] += w * m.M[k];
        out.Wp[k] += w * m.Wp[k];
      }
      out.mu += w * m.mu;
      out.w0[0] += w * m.w0[0];
      out.w0[1] += w * m.w0[1];
    }
    if (wSum > 1e-6) {
      for (let k = 0; k < 4; k++) {
        out.B[k] /= wSum;
        out.M[k] /= wSum;
        out.Wp[k] /= wSum;
      }
      out.mu /= wSum;
      out.w0[0] /= wSum;
      out.w0[1] /= wSum;
    } else {
      out.B = [1, 0, 0, 1];
      out.M = [1, 0, 0, 1];
      out.mu = 2.8;
    }
    return out;
  }

  // =========================================================================
  // Shared Model-Based Manipulation Planner (Identical for ALL Agents!)
  // =========================================================================
  // Uses ONLY the agent's current learned dynamics model (B, M, mu, w0, Wp)
  // + optional continuous surprise signal (0 for Single-fast & Oracle).
  function computeDetourSubgoal(px, py, gx, gy, hazards, safetyPad) {
    const dx = gx - px;
    const dy = gy - py;
    const dist = Math.hypot(dx, dy);
    if (dist < 0.25) return [gx, gy];
    const ux = dx / dist, uy = dy / dist;

    let worstH = null;
    let worstProj = 1e9;
    for (let i = 0; i < hazards.length; i++) {
      const h = hazards[i];
      const hx = h.x - px, hy = h.y - py;
      const proj = hx * ux + hy * uy;
      if (proj <= 0.05 || proj >= dist - 0.05) continue;
      const perp = Math.abs(hx * (-uy) + hy * ux);
      const clearR = h.r + R_OBJ + safetyPad + 0.13;
      if (perp < clearR && proj < worstProj) {
        worstProj = proj;
        worstH = h;
      }
    }
    if (!worstH) return [gx, gy];

    // Pick left or right tangent around blocking hazard that stays well inside arena
    const clearR = worstH.r + R_OBJ + safetyPad + 0.28;
    const tx1 = worstH.x - uy * clearR;
    const ty1 = worstH.y + ux * clearR;
    const tx2 = worstH.x + uy * clearR;
    const ty2 = worstH.y - ux * clearR;

    const scoreSide = (tx, ty) => {
      let s = Math.hypot(tx - px, ty - py) + Math.hypot(gx - tx, gy - ty);
      if (Math.abs(tx) > ARENA_X - 0.28 || Math.abs(ty) > ARENA_Y - 0.25) s += 3.0;
      for (let i = 0; i < hazards.length; i++) {
        const h = hazards[i];
        if (h === worstH) continue;
        const d = Math.hypot(tx - h.x, ty - h.y);
        if (d < h.r + R_OBJ + 0.16) s += 4.0;
      }
      return s;
    };
    return scoreSide(tx1, ty1) <= scoreSide(tx2, ty2) ? [tx1, ty1] : [tx2, ty2];
  }

  function planManipulationAction(world, model, surprise, plannerState, t) {
    const { px, py, vpx, vpy, qx, qy, vqx, vqy, goal, hazards } = world;
    const safetyPad = 0.055 + 0.08 * surprise;

    // --- Step A: Short-horizon sampling MPC over object push impulse f_des ---
    let bestF = plannerState.bestF || [0, 0];
    let bestTraj = plannerState.bestTraj || null;
    plannerState.mpcTick = (plannerState.mpcTick || 0) + 1;

    if (plannerState.mpcTick % 3 === 1 || !plannerState.bestF) {
      const [subGx, subGy] = computeDetourSubgoal(px, py, goal.x, goal.y, hazards, safetyPad);
      const isFinalLeg = Math.hypot(subGx - goal.x, subGy - goal.y) < 0.05;

      const H = 15;
      const hDt = DT * 2.5; // ~0.625 s rollout
      const candidates = [[0, 0]];
      const dirs = 12;
      for (let d = 0; d < dirs; d++) {
        const ang = (d / dirs) * Math.PI * 2;
        const ca = Math.cos(ang), sa = Math.sin(ang);
        candidates.push([ca * 3.5, sa * 3.5]);
        candidates.push([ca * 8.0, sa * 8.0]);
      }
      const gdx = subGx - px;
      const gdy = subGy - py;
      const gDist = Math.hypot(gdx, gdy);
      if (gDist > 1e-4) {
        const gx = gdx / gDist, gy = gdy / gDist;
        candidates.push([gx * 1.8, gy * 1.8]);
        candidates.push([gx * 5.0, gy * 5.0]);
        candidates.push([gx * 9.5, gy * 9.5]);
      }
      // Counter-drift / hold candidate (vital for Bungee & Ice!)
      const curWx = model.w0[0] + model.Wp[0] * px + model.Wp[1] * py;
      const curWy = model.w0[1] + model.Wp[2] * px + model.Wp[3] * py;
      candidates.push([-curWx, -curWy]);
      if (gDist > 1e-4) {
        const gx = gdx / gDist, gy = gdy / gDist;
        candidates.push([gx * 5.0 - curWx, gy * 5.0 - curWy]);
      }
      // Braking candidate opposite velocity (vital on Ice!)
      const vMag = Math.hypot(vpx, vpy);
      if (vMag > 0.12) {
        const bx = -vpx / vMag, by = -vpy / vMag;
        candidates.push([bx * 3.5, by * 3.5]);
        candidates.push([bx * 7.5, by * 7.5]);
      }

      const wp0 = model.Wp[0], wp1 = model.Wp[1], wp2 = model.Wp[2], wp3 = model.Wp[3];
      const w0x = model.w0[0], w0y = model.w0[1], mu = model.mu;
      const nHaz = hazards.length;

      let bestCost = 1e12;
      let winFx = 0, winFy = 0;

      for (let c = 0; c < candidates.length; c++) {
        const fx = clamp(candidates[c][0], -11, 11);
        const fy = clamp(candidates[c][1], -11, 11);
        let sx = px, sy = py, svx = vpx, svy = vpy;
        let cost = 0;
        for (let step = 0; step < H; step++) {
          const pushGain = step < 6 ? 1.0 : 0.0;
          const ax = fx * pushGain - mu * svx + w0x + wp0 * sx + wp1 * sy;
          const ay = fy * pushGain - mu * svy + w0y + wp2 * sx + wp3 * sy;
          svx += ax * hDt;
          svy += ay * hDt;
          sx += svx * hDt;
          sy += svy * hDt;

          if (sx > ARENA_X - R_OBJ - 0.06 || sx < -ARENA_X + R_OBJ + 0.06) cost += 8.0;
          if (sy > ARENA_Y - R_OBJ - 0.06 || sy < -ARENA_Y + R_OBJ + 0.06) cost += 8.0;

          for (let hi = 0; hi < nHaz; hi++) {
            const h = hazards[hi];
            const hdx = sx - h.x, hdy = sy - h.y;
            const hd2 = hdx * hdx + hdy * hdy;
            const safeR = h.r + R_OBJ + safetyPad;
            if (hd2 < safeR * safeR) {
              const hd = Math.sqrt(hd2);
              const pen = (safeR - hd) / safeR;
              cost += 90.0 * pen * pen + (hd < h.r + R_OBJ * 0.85 ? 140.0 : 0);
            }
          }

          const dSub = Math.hypot(sx - subGx, sy - subGy);
          cost += dSub * (step === H - 1 ? 10.0 : 0.65);
        }
        if (isFinalLeg) {
          const endDist = Math.hypot(sx - goal.x, sy - goal.y);
          if (endDist < 0.45) {
            cost += Math.hypot(svx, svy) * 2.2;
          }
        }
        cost += (0.018 + 0.06 * surprise) * Math.hypot(fx, fy);

        if (cost < bestCost) {
          bestCost = cost;
          winFx = fx;
          winFy = fy;
        }
      }

      bestF = [winFx, winFy];
      bestTraj = [];
      let sx = px, sy = py, svx = vpx, svy = vpy;
      for (let step = 0; step < H; step++) {
        const pushGain = step < 6 ? 1.0 : 0.0;
        const ax = winFx * pushGain - mu * svx + w0x + wp0 * sx + wp1 * sy;
        const ay = winFy * pushGain - mu * svy + w0y + wp2 * sx + wp3 * sy;
        svx += ax * hDt;
        svy += ay * hDt;
        sx += svx * hDt;
        sy += svy * hDt;
        if (step % 2 === 0) bestTraj.push([sx, sy]);
      }
    }

    // --- Step B: Invert learned contact matrix M to find push contact angle ---
    const fMag = Math.hypot(bestF[0], bestF[1]);
    let targetQx = qx;
    let targetQy = qy;
    let targetVqx = 0;
    let targetVqy = 0;
    let desiredPushDir = [0, 0];
    const wantPush = fMag > 0.55;

    if (wantPush) {
      const Minv = dampedInv2(model.M, 0.08);
      let nVec = mat2Vec(Minv, bestF[0], bestF[1]);
      const nLen = Math.hypot(nVec[0], nVec[1]);
      if (nLen < 1e-4) {
        nVec = [bestF[0] / fMag, bestF[1] / fMag];
      } else {
        nVec = [nVec[0] / nLen, nVec[1] / nLen];
      }

      // Soft Surprise Active Contact Probe:
      // Gently alternates push angle when surprised so 2 independent contact vectors identify M
      if (surprise > 0.22) {
        const probeSign = Math.sin(t * 2.8) >= 0 ? 1 : -1;
        const probeAng = probeSign * 0.50 * surprise;
        const ca = Math.cos(probeAng), sa = Math.sin(probeAng);
        nVec = [ca * nVec[0] - sa * nVec[1], sa * nVec[0] + ca * nVec[1]];
      }

      desiredPushDir = nVec;

      const contactR = R_AGENT + R_OBJ;
      const stageDist = contactR + 0.06;
      const stageX = px - nVec[0] * stageDist;
      const stageY = py - nVec[1] * stageDist;

      const relX = qx - px;
      const relY = qy - py;
      const relDist = Math.hypot(relX, relY);
      const alignDot = relDist > 1e-4 ? (relX * (-nVec[0]) + relY * (-nVec[1])) / relDist : -1;

      if (alignDot > 0.76 && relDist < contactR + 0.24) {
        // Cleanly aligned behind the desired contact normal: drive firmly into contact & track object vel
        const pushSpeed = clamp(0.28 + 0.085 * fMag * (1 - 0.30 * surprise), 0.25, 1.15);
        const pushDepth = clamp(0.03 + 0.008 * fMag, 0.03, 0.09);
        targetQx = px - nVec[0] * (contactR - pushDepth);
        targetQy = py - nVec[1] * (contactR - pushDepth);
        targetVqx = vpx + nVec[0] * pushSpeed;
        targetVqy = vpy + nVec[1] * pushSpeed;
      } else if (alignDot < 0.76) {
        // Orbit around the object without grazing it!
        const orbitR = contactR + 0.15;
        const curAng = Math.atan2(relY, relX);
        const desAng = Math.atan2(-nVec[1], -nVec[0]);
        let diff = desAng - curAng;
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;
        const stepAng = curAng + clamp(diff, -0.95, 0.95);
        targetQx = px + Math.cos(stepAng) * orbitR;
        targetQy = py + Math.sin(stepAng) * orbitR;
        targetVqx = vpx;
        targetVqy = vpy;
      } else {
        targetQx = stageX;
        targetQy = stageY;
        targetVqx = vpx;
        targetVqy = vpy;
      }
    } else {
      // Coasting: back off gently so object settles inside goal
      const rx = qx - px;
      const ry = qy - py;
      const rd = Math.hypot(rx, ry) || 1;
      const hoverDist = R_AGENT + R_OBJ + 0.18;
      targetQx = px + (rx / rd) * hoverDist;
      targetQy = py + (ry / rd) * hoverDist;
    }

    targetQx = clamp(targetQx, -ARENA_X + R_AGENT + 0.02, ARENA_X - R_AGENT - 0.02);
    targetQy = clamp(targetQy, -ARENA_Y + R_AGENT + 0.02, ARENA_Y - R_AGENT - 0.02);

    // --- Step C: Invert learned effector matrix B ---
    const kp = 28.0;
    const kd = 5.5;
    const desAqx = kp * (targetQx - qx) + kd * (targetVqx - vqx);
    const desAqy = kp * (targetQy - qy) + kd * (targetVqy - vqy);

    const rhsX = desAqx + AGENT_DRAG * vqx;
    const rhsY = desAqy + AGENT_DRAG * vqy;
    const Binv = dampedInv2(model.B, 0.10);
    let ux = (Binv[0] * rhsX + Binv[1] * rhsY) / AGENT_GAIN;
    let uy = (Binv[2] * rhsX + Binv[3] * rhsY) / AGENT_GAIN;

    // Soft Continuous Surprise Effector Probe:
    // Smooth micro-wiggle scaled by surprise so B is rapidly identified on flip
    if (surprise > 0.15) {
      const amp = 0.45 * surprise;
      ux += amp * Math.sin(t * 17.3);
      uy += amp * Math.cos(t * 13.1);
    }

    const uNorm = Math.hypot(ux, uy);
    if (uNorm > 1) {
      ux /= uNorm;
      uy /= uNorm;
    }

    plannerState.bestF = bestF;
    plannerState.bestTraj = bestTraj;
    plannerState.desiredPushDir = desiredPushDir;
    plannerState.targetQ = [targetQx, targetQy];

    return [ux, uy];
  }

  // =========================================================================
  // Agent 1: Single Continuous Learner (Fair Strong Baseline)
  // =========================================================================
  function createSingleFastAgent(opts) {
    const o = Object.assign({ lambdaEff: 0.94, lambdaObj: 0.96, dither: 0.05 }, opts);
    const model = createDynamicsModel(0);
    const plannerState = {};
    let stepCount = 0;

    return {
      name: 'Single-Fast (Continuous)',
      type: 'single',
      model,
      plannerState,
      surprise: 0,
      act(world) {
        stepCount++;
        const u = planManipulationAction(world, model, 0, plannerState, world.t);
        // Mild persistent dither so flipped B doesn't stall at u=0
        const dx = o.dither * Math.sin(stepCount * 0.41);
        const dy = o.dither * Math.cos(stepCount * 0.29);
        return [clamp(u[0] + dx, -1, 1), clamp(u[1] + dy, -1, 1)];
      },
      observe(obs) {
        updateModel(model, obs, {
          gainScale: 1.0,
          lambdaEff: o.lambdaEff,
          lambdaObj: o.lambdaObj,
        });
      },
      getActiveModel() {
        return model;
      },
      getTelemetry() {
        return {
          surprise: 0,
          activeIdx: 0,
          archiveSize: 1,
          responsibilities: [1],
          models: [model],
          recalls: 0,
          spawns: 0,
        };
      },
    };
  }

  // =========================================================================
  // Agent 2: Soft-Surprise Memory + Active Probing (Soft-MOSAIC)
  // =========================================================================
  const SLOT_COLORS = ['#3b82f6', '#f59e0b', '#a855f7', '#06b6d4', '#ec4899', '#10b981'];

  function createSoftMosaicAgent(opts) {
    const o = Object.assign({
      maxArchive: 6,
      beta: 3.2,             // responsibility sharpness
      surpriseTau: 1.05,     // normalized error center for sigmoid surprise
      surpriseSlope: 2.4,    // sigmoid slope
      spawnThreshold: 0.72,  // sustained surprise needed to spawn a new specialist
      spawnHoldTime: 1.05,   // seconds of sustained surprise before spawning (ignores 0.35s gusts!)
      lambdaEff: 0.93,
      lambdaObj: 0.955,
    }, opts);

    const first = createDynamicsModel(0);
    first.color = SLOT_COLORS[0];
    const archive = [first];
    let responsibilities = [1.0];
    let activeIdx = 0;
    let prevTopIdx = 0;
    let surprise = 0;
    let highSurpriseTimer = 0;
    let recalls = 0;
    let spawns = 0;
    let lastRecallFlash = 0;
    const plannerState = {};
    let blended = blendModels(archive, responsibilities);

    function modelScoreError(m) {
      return 0.45 * m.errEff + 0.42 * m.errObjFree + 0.85 * m.errObjContact;
    }

    function modelDistance(a, b) {
      let d = 0;
      for (let i = 0; i < 4; i++) {
        d += Math.abs(a.B[i] - b.B[i]) * 1.2;
        d += Math.abs(a.M[i] - b.M[i]) * 1.1;
        d += Math.abs(a.Wp[i] - b.Wp[i]) * 0.45;
      }
      d += Math.abs(a.mu - b.mu) * 0.45;
      d += Math.hypot(a.w0[0] - b.w0[0], a.w0[1] - b.w0[1]) * 0.45;
      return d;
    }

    return {
      name: 'Soft-Surprise Memory',
      type: 'mosaic',
      archive,
      plannerState,
      get surprise() { return surprise; },
      get lastRecallFlash() { return lastRecallFlash; },
      act(world) {
        lastRecallFlash = Math.max(0, lastRecallFlash - DT * 2.0);
        blended = blendModels(archive, responsibilities);
        return planManipulationAction(world, blended, surprise, plannerState, world.t);
      },
      observe(obs) {
        const {
          ux, uy, vqx, vqy, px, py, vpx, vpy, fn, nx, ny, aqx, aqy, apx, apy,
        } = obs;
        const uMag = Math.hypot(ux, uy);
        const isContact = fn >= 0.35;
        const isFree = fn < 0.05;

        // 1. Score ALL archived models simultaneously on the latest observation
        //    Tight Huber deltas prevent brief random gusts from blowing up errors!
        for (let i = 0; i < archive.length; i++) {
          const m = archive[i];
          if (uMag > 0.08) {
            const pq = predictEffector(m, ux, uy, vqx, vqy, fn, nx, ny);
            const eq = Math.hypot(aqx - pq[0], aqy - pq[1]);
            const hq = huberLoss(eq, 1.8);
            m.errEff = 0.90 * m.errEff + 0.10 * hq;
          }
          const pp = predictObject(m, px, py, vpx, vpy, fn, nx, ny);
          const ep = Math.hypot(apx - pp[0], apy - pp[1]);
          if (isContact) {
            const hc = huberLoss(ep, 2.4);
            m.errObjContact = 0.74 * m.errObjContact + 0.26 * hc;
          } else if (isFree) {
            const hf = huberLoss(ep, 1.6);
            m.errObjFree = 0.92 * m.errObjFree + 0.08 * hf;
          }
        }

        // 2. Soft Responsibility Weights (softmax over negative smoothed error)
        let minErr = 1e9;
        let topIdx = 0;
        const rawErrs = new Array(archive.length);
        for (let i = 0; i < archive.length; i++) {
          const e = modelScoreError(archive[i]);
          rawErrs[i] = e;
          if (e < minErr) {
            minErr = e;
            topIdx = i;
          }
        }

        const logits = new Array(archive.length);
        let sumExp = 0;
        for (let i = 0; i < archive.length; i++) {
          logits[i] = Math.exp(-o.beta * (rawErrs[i] - minErr));
          sumExp += logits[i];
        }
        responsibilities = logits.map((v) => v / Math.max(1e-9, sumExp));
        activeIdx = topIdx;

        // Detect clean recall of an already-consolidated specialist
        if (topIdx !== prevTopIdx && responsibilities[topIdx] > 0.65 && archive[topIdx].maturity > 0.45) {
          recalls += 1;
          lastRecallFlash = 1.0;
        }
        if (responsibilities[topIdx] > 0.65) {
          prevTopIdx = topIdx;
        }

        // 3. Soft Continuous Surprise Signal S(t) in [0, 1]
        const instantSurprise = 1 / (1 + Math.exp(-o.surpriseSlope * (minErr - o.surpriseTau)));
        surprise = 0.92 * surprise + 0.08 * instantSurprise;

        // 4. Spawn a new specialist module ONLY if sustained surprise holds AND
        //    the current top module is already consolidated (protects old memories!).
        if (surprise > o.spawnThreshold && archive[topIdx].maturity > 0.40) {
          highSurpriseTimer += DT;
        } else {
          highSurpriseTimer = Math.max(0, highSurpriseTimer - DT * 2.5);
        }

        if (highSurpriseTimer >= o.spawnHoldTime) {
          highSurpriseTimer = 0;
          let immatureIdx = -1;
          for (let i = 0; i < archive.length; i++) {
            if (archive[i].maturity < 0.35) {
              immatureIdx = i;
              break;
            }
          }
          if (immatureIdx >= 0) {
            const fresh = createDynamicsModel(archive[immatureIdx].id);
            fresh.color = archive[immatureIdx].color;
            fresh.errEff = 0.25;
            fresh.errObjFree = 0.25;
            fresh.errObjContact = 0.25;
            archive[immatureIdx] = fresh;
            activeIdx = immatureIdx;
          } else if (archive.length < o.maxArchive) {
            const newId = archive.length;
            const fresh = createDynamicsModel(newId);
            fresh.color = SLOT_COLORS[newId % SLOT_COLORS.length];
            fresh.errEff = 0.25;
            fresh.errObjFree = 0.25;
            fresh.errObjContact = 0.25;
            archive.push(fresh);
            responsibilities.push(0.5);
            activeIdx = newId;
            prevTopIdx = newId;
            spawns += 1;
          } else {
            let victim = 0;
            let minUse = 1e12;
            for (let i = 0; i < archive.length; i++) {
              if (i !== topIdx && archive[i].activeTime < minUse) {
                minUse = archive[i].activeTime;
                victim = i;
              }
            }
            const fresh = createDynamicsModel(archive[victim].id);
            fresh.color = archive[victim].color;
            fresh.errEff = 0.25;
            fresh.errObjFree = 0.25;
            fresh.errObjContact = 0.25;
            archive[victim] = fresh;
            activeIdx = victim;
            prevTopIdx = victim;
            spawns += 1;
          }
          responsibilities = archive.map((_, i) => (i === activeIdx ? 0.85 : 0.15 / Math.max(1, archive.length - 1)));
        }

        // 5. Soft Plasticity-Gated Learning + Consolidation
        for (let i = 0; i < archive.length; i++) {
          const m = archive[i];
          const r = responsibilities[i];
          if (r > 0.45) m.activeTime += DT;

          const protection = 1 - 0.96 * m.maturity;
          const plasticity = r * clamp(protection + 0.12 * surprise * (1 - m.maturity), 0.015, 1.0);
          if (r > 0.15) {
            updateModel(m, obs, {
              gainScale: plasticity,
              lambdaEff: o.lambdaEff,
              lambdaObj: o.lambdaObj,
            });
          }

          if (r > 0.55 && rawErrs[i] < 0.45 && m.contactSamples > 12 && m.motionSamples > 55) {
            m.maturity = Math.min(1.0, m.maturity + DT * 0.30);
          }
        }

        // Deduplicate: if an immature module converges right on top of a mature specialist, merge it!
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
      getActiveModel() {
        return blended;
      },
      getTelemetry() {
        return {
          surprise,
          activeIdx,
          archiveSize: archive.length,
          responsibilities: responsibilities.slice(),
          models: archive,
          recalls,
          spawns,
          lastRecallFlash,
        };
      },
    };
  }

  // Pure parameter-derived physical label for UI memory cards (no oracle info!)
  function describeLearnedModel(m) {
    if (m.contactSamples < 5 && m.motionSamples < 25) return 'Probing...';
    const tags = [];
    // Check effector flip (trace(B) < 0)
    const bTrace = m.B[0] + m.B[3];
    if (bTrace < -0.5) tags.push('Flip B');
    // Check contact skew angle atan2(M[2], M[0])
    const skewDeg = Math.round((Math.atan2(m.M[2], m.M[0]) * 180) / Math.PI);
    if (Math.abs(skewDeg) >= 20) {
      tags.push(`Skew ${skewDeg > 0 ? '+' : ''}${skewDeg}°`);
    }
    // Check spring stiffness (-0.5*(Wp00 + Wp11))
    const kEst = -0.5 * (m.Wp[0] + m.Wp[3]);
    if (kEst > 0.45) tags.push(`Spring ${kEst.toFixed(1)}`);
    // Check low friction (Ice)
    if (m.mu < 1.2) tags.push(`Ice μ=${m.mu.toFixed(1)}`);
    if (tags.length === 0) return `Normal μ=${m.mu.toFixed(1)}`;
    return tags.join(' · ');
  }

  // =========================================================================
  // Agent 3: Oracle (Upper Bound for Verification)
  // =========================================================================
  function createOracleAgent() {
    const plannerState = {};
    let currentRegime = makeRegimes()[0];
    return {
      name: 'Oracle',
      type: 'oracle',
      plannerState,
      setRegime(r) { currentRegime = r; },
      act(world) {
        return planManipulationAction(world, currentRegime, 0, plannerState, world.t);
      },
      observe() {},
      getActiveModel() { return currentRegime; },
      getTelemetry() {
        return { surprise: 0, activeIdx: 0, archiveSize: 5, responsibilities: [1], models: [currentRegime], recalls: 0, spawns: 0 };
      },
    };
  }

  // Coach Curriculum helper: sequences regimes (learn phase -> pop-quiz recall phase)
  function getDefaultCurriculum() {
    return [
      { regimeIdx: 0, duration: 15, phase: 'Learn: Normal' },
      { regimeIdx: 1, duration: 18, phase: 'Learn: Skew Pivot' },
      { regimeIdx: 2, duration: 18, phase: 'Learn: Bungee Spring' },
      { regimeIdx: 3, duration: 18, phase: 'Learn: Ice + Drift' },
      { regimeIdx: 4, duration: 18, phase: 'Learn: Flipped + Skew' },
      // Pop quiz: revisit previously learned dynamics!
      { regimeIdx: 1, duration: 15, phase: 'Recall: Skew Pivot' },
      { regimeIdx: 3, duration: 15, phase: 'Recall: Ice + Drift' },
      { regimeIdx: 2, duration: 15, phase: 'Recall: Bungee Spring' },
      { regimeIdx: 4, duration: 15, phase: 'Recall: Flipped + Skew' },
      { regimeIdx: 0, duration: 13, phase: 'Recall: Normal' },
    ];
  }

  const API = {
    DT,
    ARENA_X,
    ARENA_Y,
    OBJ_LIM_X,
    OBJ_LIM_Y,
    R_AGENT,
    R_OBJ,
    R_GOAL,
    R_HAZARD,
    makeRegimes,
    createRng,
    randn,
    createTaskStream,
    createWorld,
    stepWorld,
    createSingleFastAgent,
    createSoftMosaicAgent,
    createOracleAgent,
    describeLearnedModel,
    getDefaultCurriculum,
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = API;
  } else {
    global.ManipSim = API;
  }
})(typeof window !== 'undefined' ? window : globalThis);
