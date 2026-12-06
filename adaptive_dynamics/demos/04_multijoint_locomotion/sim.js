// Demo 04: Multi-Joint 2D Articulated Locomotion — Non-Convex Online Gait Discovery,
// Soft Surprise + True Boredom Modulation, and Consolidated Gait Memory Recall.
//
// Body: 2D side-view 4-joint articulated walker/crawler (Torso + Front Leg [hip, knee] + Back Leg [hip, knee])
// simulated via Position-Based Dynamics (PBD/Verlet) with real gravity, ground contact, Coulomb friction,
// and PD joint-angle actuators driven by a 13-parameter rhythmic CPG (Central Pattern Generator).

(function (global) {
  'use strict';

  const DT = 1 / 60;
  const SUBSTEPS = 4;
  const SUB_DT = DT / SUBSTEPS;

  // Body dimensions (meters)
  const L_TORSO = 0.68;
  const L_THIGH = 0.36;
  const L_SHIN = 0.36;
  const FOOT_R = 0.045;
  const TORSO_R = 0.08;

  // Joint angle limits (radians, relative to parent segment)
  // j0: Back Hip (relative to torso), j1: Back Knee (relative to back thigh)
  // j2: Front Hip (relative to torso), j3: Front Knee (relative to front thigh)
  const JOINT_LIMITS = [
    [-2.45, -0.55], // back hip: hangs downward (-pi/2 ± swing)
    [-1.45, 1.45],  // back knee
    [-2.45, -0.55], // front hip
    [-1.45, 1.45],  // front knee
  ];

  function clamp(v, lo, hi) {
    return v < lo ? lo : v > hi ? hi : v;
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

  function randn(rng) {
    const u1 = Math.max(1e-9, rng());
    const u2 = rng();
    return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
  }

  // 5 genuinely gait-incompatible body/terrain regimes:
  // A gait optimized for one regime actively stalls, trips, or walks backward in the others!
  function makeRegimes() {
    return [
      {
        id: 'healthy',
        name: 'Healthy Stride (Normal)',
        short: 'Healthy',
        color: '#3b82f6',
        desc: 'All 4 joints healthy, normal grip. Discovers a crisp alternating forward stride.',
        gravity: 9.8,
        slope: 0.0,
        friction: 1.15,
        jointGain: [1.0, 1.0, 1.0, 1.0],
        jointLocked: [false, false, false, false],
        lockedAngle: [0, 0, 0, 0],
        jointInvert: [1, 1, 1, 1],
      },
      {
        id: 'inverted_motors',
        name: 'Reversed Actuators (All Flipped)',
        short: 'All Flipped',
        color: '#ec4899',
        desc: 'All 4 joint actuators reversed! The Healthy gait marches BACKWARD — must discover a phase-reversed stride.',
        gravity: 9.8,
        slope: 0.0,
        friction: 1.15,
        jointGain: [1.0, 1.0, 1.0, 1.0],
        jointLocked: [false, false, false, false],
        lockedAngle: [0, 0, 0, 0],
        jointInvert: [-1, -1, -1, -1],
      },
      {
        id: 'front_broken',
        name: 'Broken Front Leg (Rigid Splint)',
        short: 'Front Broken',
        color: '#ef4444',
        desc: 'Front leg splinted & immobilized! Old stride trips — must discover a back-leg hopping/pushing limp.',
        gravity: 9.8,
        slope: 0.0,
        friction: 1.15,
        jointGain: [1.25, 1.25, 0.0, 0.0],
        jointLocked: [false, false, true, true],
        lockedAngle: [0, 0, -1.25, -0.85],
        jointInvert: [1, 1, 1, 1],
      },
      {
        id: 'back_broken',
        name: 'Broken Back Leg (Dragged Rear)',
        short: 'Back Broken',
        color: '#f59e0b',
        desc: 'Back leg frozen dragging behind & front knee reversed! Must discover a front-leg hand-over-hand pull crawl.',
        gravity: 9.8,
        slope: 0.0,
        friction: 1.15,
        jointGain: [0.0, 0.0, 1.25, 1.25],
        jointLocked: [true, true, false, false],
        lockedAngle: [-1.95, -0.85, 0, 0],
        jointInvert: [1, 1, 1, -1],
      },
      {
        id: 'heavy_cross',
        name: 'Heavy Uphill + Cross-Flipped Legs',
        short: 'Heavy + Cross',
        color: '#a855f7',
        desc: '1.35× gravity, uphill slope, AND opposite leg polarity (back hip & front knee inverted). Requires a custom power crawl.',
        gravity: 13.2,
        slope: 0.08,
        friction: 1.25,
        jointGain: [1.3, 1.3, 1.3, 1.3],
        jointLocked: [false, false, false, false],
        lockedAngle: [0, 0, 0, 0],
        jointInvert: [-1, 1, 1, -1],
      },
    ];
  }

  // =========================================================================
  // 2D Articulated Walker Physics (6-Node PBD / Verlet + Angular PD Actuators)
  // Nodes:
  //   0: Back Hip (bh), 1: Front Shoulder (fs)
  //   2: Back Knee (bk), 3: Back Foot (bf)
  //   4: Front Knee (fk), 5: Front Foot (ff)
  // =========================================================================
  function createBody(startX) {
    const x0 = startX || 0;
    const h = 0.62;
    const pts = [
      { x: x0 - L_TORSO * 0.5, y: h, ox: x0 - L_TORSO * 0.5, oy: h, invM: 1 / 2.2, r: TORSO_R },       // 0: back hip
      { x: x0 + L_TORSO * 0.5, y: h, ox: x0 + L_TORSO * 0.5, oy: h, invM: 1 / 2.2, r: TORSO_R },       // 1: front shoulder
      { x: x0 - L_TORSO * 0.5 - 0.06, y: h - L_THIGH, ox: x0 - L_TORSO * 0.5 - 0.06, oy: h - L_THIGH, invM: 1 / 0.65, r: 0.05 }, // 2: back knee
      { x: x0 - L_TORSO * 0.5 + 0.02, y: h - L_THIGH - L_SHIN + 0.06, ox: x0 - L_TORSO * 0.5 + 0.02, oy: h - L_THIGH - L_SHIN + 0.06, invM: 1 / 0.45, r: FOOT_R }, // 3: back foot
      { x: x0 + L_TORSO * 0.5 + 0.06, y: h - L_THIGH, ox: x0 + L_TORSO * 0.5 + 0.06, oy: h - L_THIGH, invM: 1 / 0.65, r: 0.05 }, // 4: front knee
      { x: x0 + L_TORSO * 0.5 - 0.02, y: h - L_THIGH - L_SHIN + 0.06, ox: x0 + L_TORSO * 0.5 - 0.02, oy: h - L_THIGH - L_SHIN + 0.06, invM: 1 / 0.45, r: FOOT_R }, // 5: front foot
    ];
    return {
      pts,
      t: 0,
      phase: 0,
      comX: x0,
      comY: h,
      vx: 0,
      vy: 0,
      torsoPitch: 0,
      jointAngles: [-1.57, 0.2, -1.57, -0.2],
      jointTargets: [-1.57, 0.2, -1.57, -0.2],
      jointErrors: [0, 0, 0, 0],
      footContacts: [false, false], // [backFoot, frontFoot]
      footSlip: 0,
      bellyScrape: false,
      totalDist: 0,
      startX: x0,
      trail: [],
      gustForce: 0,
    };
  }

  function wrapAngle(a) {
    while (a > Math.PI) a -= Math.PI * 2;
    while (a < -Math.PI) a += Math.PI * 2;
    return a;
  }

  function solveDistance(a, b, restLen, stiff) {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const d = Math.hypot(dx, dy);
    if (d < 1e-6) return;
    const wSum = a.invM + b.invM;
    if (wSum < 1e-9) return;
    const diff = ((d - restLen) / d) * stiff;
    const corrA = (a.invM / wSum) * diff;
    const corrB = (b.invM / wSum) * diff;
    a.x += dx * corrA;
    a.y += dy * corrA;
    b.x -= dx * corrB;
    b.y -= dy * corrB;
  }

  // Softly rotate child node C around joint B to track desired relative angle to parent segment A->B
  function solveJointAngle(A, B, C, desiredRelAng, strength, restLen) {
    if (strength <= 1e-5) return;
    const parentAng = Math.atan2(B.y - A.y, B.x - A.x);
    const curChildAng = Math.atan2(C.y - B.y, C.x - B.x);
    const curRel = wrapAngle(curChildAng - parentAng);
    const err = wrapAngle(desiredRelAng - curRel);
    const delta = clamp(err * strength, -0.26, 0.26);

    // Rotate C around B by +delta (and react softly on A & B to conserve angular momentum!)
    const targetAng = curChildAng + delta;
    const tx = B.x + Math.cos(targetAng) * restLen;
    const ty = B.y + Math.sin(targetAng) * restLen;
    const dx = tx - C.x;
    const dy = ty - C.y;

    const wC = C.invM;
    const wB = B.invM * 0.45;
    const wA = A.invM * 0.25;
    const wTot = wC + wB + wA;
    C.x += dx * (wC / wTot);
    C.y += dy * (wC / wTot);
    B.x -= dx * (wB / wTot);
    B.y -= dy * (wB / wTot);
    A.x -= dx * (wA / wTot);
    A.y -= dy * (wA / wTot);
  }

  function measureJointAngles(pts) {
    const torsoAng = Math.atan2(pts[1].y - pts[0].y, pts[1].x - pts[0].x);
    const backThighAng = Math.atan2(pts[2].y - pts[0].y, pts[2].x - pts[0].x);
    const backShinAng = Math.atan2(pts[3].y - pts[2].y, pts[3].x - pts[2].x);
    const frontThighAng = Math.atan2(pts[4].y - pts[1].y, pts[4].x - pts[1].x);
    const frontShinAng = Math.atan2(pts[5].y - pts[4].y, pts[5].x - pts[4].x);
    return [
      wrapAngle(backThighAng - torsoAng),
      wrapAngle(backShinAng - backThighAng),
      wrapAngle(frontThighAng - torsoAng),
      wrapAngle(frontShinAng - frontThighAng),
    ];
  }

  function stepBody(body, regime, targetAngles, gustX) {
    const pts = body.pts;
    const prevComX = 0.5 * (pts[0].x + pts[1].x);
    const prevComY = 0.5 * (pts[0].y + pts[1].y);

    // Apply physical joint inversion / lock / weakness from active regime!
    const effTargets = [0, 0, 0, 0];
    const effStiff = [0, 0, 0, 0];
    for (let j = 0; j < 4; j++) {
      if (regime.jointLocked[j]) {
        effTargets[j] = regime.lockedAngle[j];
        effStiff[j] = 0.55; // frozen stiff at the locked splint angle!
      } else {
        const mid = 0.5 * (JOINT_LIMITS[j][0] + JOINT_LIMITS[j][1]);
        const invT = mid + regime.jointInvert[j] * (targetAngles[j] - mid);
        effTargets[j] = clamp(invT, JOINT_LIMITS[j][0], JOINT_LIMITS[j][1]);
        effStiff[j] = 0.31 * regime.jointGain[j];
      }
    }

    let slipAccum = 0;
    let backContact = false;
    let frontContact = false;

    for (let sub = 0; sub < SUBSTEPS; sub++) {
      // 1. Verlet integrate with gravity, slope, gentle air damping, and optional wind gust
      const gx = -regime.gravity * Math.sin(regime.slope) + (gustX || 0);
      const gy = -regime.gravity * Math.cos(regime.slope);

      for (let i = 0; i < pts.length; i++) {
        const p = pts[i];
        const vx = (p.x - p.ox) * 0.992;
        const vy = (p.y - p.oy) * 0.992;
        p.ox = p.x;
        p.oy = p.y;
        p.x += vx + gx * SUB_DT * SUB_DT;
        p.y += vy + gy * SUB_DT * SUB_DT;
      }

      // 2. Angular joint actuators + upright torso gentle stabilization (prevents flipping upside down)
      solveJointAngle(pts[1], pts[0], pts[2], effTargets[0], effStiff[0], L_THIGH); // back hip
      solveJointAngle(pts[0], pts[2], pts[3], effTargets[1], effStiff[1], L_SHIN);  // back knee
      solveJointAngle(pts[0], pts[1], pts[4], effTargets[2], effStiff[2], L_THIGH); // front hip
      solveJointAngle(pts[1], pts[4], pts[5], effTargets[3], effStiff[3], L_SHIN);  // front knee

      // Self-righting torso pitch limit (±0.75 rad) so chassis tilts & bobs realistically
      // without ever somersaulting upside-down into a backward-facing lock!
      const tdx = pts[1].x - pts[0].x;
      const tdy = pts[1].y - pts[0].y;
      const tAng = Math.atan2(tdy, tdx);
      if (Math.abs(tAng) > 0.65) {
        const clamped = clamp(tAng, -0.65, 0.65);
        const mx = 0.5 * (pts[0].x + pts[1].x);
        const my = 0.5 * (pts[0].y + pts[1].y);
        const halfL = 0.5 * Math.hypot(tdx, tdy);
        const tx0 = mx - Math.cos(clamped) * halfL;
        const ty0 = my - Math.sin(clamped) * halfL;
        const tx1 = mx + Math.cos(clamped) * halfL;
        const ty1 = my + Math.sin(clamped) * halfL;
        pts[0].x += (tx0 - pts[0].x) * 0.35;
        pts[0].y += (ty0 - pts[0].y) * 0.35;
        pts[1].x += (tx1 - pts[1].x) * 0.35;
        pts[1].y += (ty1 - pts[1].y) * 0.35;
      }

      // 3. Rigid skeletal bone length constraints (4 iterations for crisp rigid limbs)
      for (let it = 0; it < 4; it++) {
        solveDistance(pts[0], pts[1], L_TORSO, 0.95);
        solveDistance(pts[0], pts[2], L_THIGH, 0.95);
        solveDistance(pts[2], pts[3], L_SHIN, 0.95);
        solveDistance(pts[1], pts[4], L_THIGH, 0.95);
        solveDistance(pts[4], pts[5], L_SHIN, 0.95);

        // Keep feet & knees from folding completely inside torso
        for (let i = 0; i < pts.length; i++) {
          const p = pts[i];
          if (p.y < p.r) {
            const pen = p.r - p.y;
            p.y = p.r;
            // Ground friction (feet have rubber grip scaled by regime.friction; torso scrapes heavily!)
            const isFoot = i === 3 || i === 5;
            const mu = isFoot ? regime.friction : 0.65;
            const dx = p.x - p.ox;
            const grip = clamp(mu * (0.65 + 4.0 * pen), 0, 0.96);
            p.x -= dx * grip;
            if (isFoot) {
              slipAccum += Math.abs(dx * (1 - grip));
              if (i === 3) backContact = true;
              if (i === 5) frontContact = true;
            }
          }
        }
      }
    }

    const curComX = 0.5 * (pts[0].x + pts[1].x);
    const curComY = 0.5 * (pts[0].y + pts[1].y);
    const vx = (curComX - prevComX) / DT;
    const vy = (curComY - prevComY) / DT;

    body.comX = curComX;
    body.comY = curComY;
    body.vx = 0.78 * body.vx + 0.22 * vx;
    body.vy = 0.78 * body.vy + 0.22 * vy;
    body.totalDist = curComX - body.startX;
    body.torsoPitch = Math.atan2(pts[1].y - pts[0].y, pts[1].x - pts[0].x);
    body.jointAngles = measureJointAngles(pts);
    body.jointTargets = targetAngles.slice();
    body.footContacts = [backContact, frontContact];
    body.footSlip = slipAccum / DT;
    body.bellyScrape = pts[0].y <= TORSO_R + 0.02 || pts[1].y <= TORSO_R + 0.02;
    body.gustForce = gustX || 0;

    for (let j = 0; j < 4; j++) {
      body.jointErrors[j] = Math.abs(wrapAngle(body.jointAngles[j] - targetAngles[j]));
    }

    body.t += DT;
    if (Math.round(body.t / DT) % 3 === 0) {
      body.trail.push([curComX, curComY]);
      if (body.trail.length > 90) body.trail.shift();
    }

    return {
      vx,
      comY: curComY,
      jointAngles: body.jointAngles,
      jointErrors: body.jointErrors,
      footSlip: body.footSlip,
      bellyScrape: body.bellyScrape,
      torsoPitch: body.torsoPitch,
    };
  }

  // =========================================================================
  // 7-Parameter Biomechanical CPG Gait Controller (Identical for BOTH Agents!)
  // Still genuinely non-convex (toroidal phases + intermittent ground impacts),
  // yet compact enough for reliable real-time online discovery in ~12-18s!
  // params = [aBack, aFront, phiBackKnee, phiFrontKnee, phiInterLeg, hipBias, freq]
  // =========================================================================
  function createInitialGait(rng) {
    // Starts clumsy / low-amplitude / poor knee phase -> barely moves (~0 m/s)
    return [
      0.22 + (rng() - 0.5) * 0.08,  // 0: back leg amplitude
      0.22 + (rng() - 0.5) * 0.08,  // 1: front leg amplitude
      0.0 + (rng() - 0.5) * 0.3,    // 2: back knee phase rel to back hip (0 = poor propulsion)
      0.0 + (rng() - 0.5) * 0.3,    // 3: front knee phase rel to front hip
      0.2 + (rng() - 0.5) * 0.3,    // 4: front-to-back inter-leg phase
      0.0,                          // 5: hip stance lean bias
      4.8,                          // 6: cadence (rad/s)
    ];
  }

  function clampGait(p) {
    const out = p.slice();
    out[0] = clamp(out[0], 0.08, 0.85);
    out[1] = clamp(out[1], 0.08, 0.85);
    out[2] = wrapAngle(out[2]);
    out[3] = wrapAngle(out[3]);
    out[4] = wrapAngle(out[4]);
    out[5] = clamp(out[5], -0.40, 0.40);
    out[6] = clamp(out[6], 3.2, 8.6);
    return out;
  }

  function evalCPG(gait, phase) {
    const aBack = gait[0], aFront = gait[1];
    const pBK = gait[2], pFK = gait[3], pInter = gait[4];
    const bias = gait[5];
    const bHip = -1.56 + bias + aBack * Math.sin(phase);
    const bKnee = 0.08 + aBack * 1.15 * Math.sin(phase + pBK);
    const fHip = -1.56 + bias + aFront * Math.sin(phase + pInter);
    const fKnee = -0.08 + aFront * 1.15 * Math.sin(phase + pInter + pFK);
    return [
      clamp(bHip, JOINT_LIMITS[0][0], JOINT_LIMITS[0][1]),
      clamp(bKnee, JOINT_LIMITS[1][0], JOINT_LIMITS[1][1]),
      clamp(fHip, JOINT_LIMITS[2][0], JOINT_LIMITS[2][1]),
      clamp(fKnee, JOINT_LIMITS[3][0], JOINT_LIMITS[3][1]),
    ];
  }

  function perturbGait(base, sigma, rng) {
    const out = base.slice();
    out[0] += randn(rng) * sigma * 0.32;
    out[1] += randn(rng) * sigma * 0.32;
    out[2] += randn(rng) * sigma * 1.35;
    out[3] += randn(rng) * sigma * 1.35;
    out[4] += randn(rng) * sigma * 1.15;
    out[5] += randn(rng) * sigma * 0.20;
    out[6] += randn(rng) * sigma * 1.15;
    return clampGait(out);
  }

  // Flip knee phases by pi (turns a backward-pushing gait into a forward-pushing gait!)
  function flipGaitPhase(base) {
    const out = base.slice();
    out[2] = wrapAngle(out[2] + Math.PI);
    out[3] = wrapAngle(out[3] + Math.PI);
    return out;
  }

  function scoreWindow(distDelta, windowSec, scrapeFrac, avgPitchAbs) {
    const speed = distDelta / Math.max(0.1, windowSec);
    return speed - 0.10 * scrapeFrac - 0.06 * avgPitchAbs;
  }

  // =========================================================================
  // Body-Dynamics Signature (Proprioceptive Fingerprint of Active World!)
  // Tracks per-joint directional responsiveness (dot(deltaTheta, cmdDelta) -> +1 normal, 0 locked, -1 flipped!)
  // plus torso height and gait speed — immediately & uniquely identifies all 5 body regimes!
  // =========================================================================
  function createGaitSlot(id, color, initGait) {
    return {
      id,
      color,
      gait: initGait.slice(),
      bestScore: -0.2,
      // Learned proprioceptive fingerprint:
      // sigResp[j] in [-1, +1]: +1 normal joint, ~0 locked/dead joint, -1 inverted actuator!
      sigResp: [0.85, 0.85, 0.85, 0.85],
      sigHeight: 0.56,
      sigSpeed: 0.25,
      sigSamples: 0,
      trialsSeen: 0,
      matchErr: 0.35,
      maturity: 0,
      activeTime: 0,
    };
  }

  function computeSignatureMismatch(slot, obsSig) {
    let d = 0;
    for (let j = 0; j < 4; j++) {
      d += Math.abs(obsSig.resp[j] - slot.sigResp[j]) * 1.45;
    }
    d += Math.abs(obsSig.height - slot.sigHeight) * 1.4;
    const speedDrop = Math.max(0, slot.sigSpeed - obsSig.speed - 0.30);
    d += speedDrop * 0.7;
    return d;
  }

  function updateSignature(slot, obsSig, alpha) {
    const a = clamp(alpha, 0.005, 0.30);
    for (let j = 0; j < 4; j++) {
      slot.sigResp[j] = (1 - a) * slot.sigResp[j] + a * obsSig.resp[j];
    }
    slot.sigHeight = (1 - a) * slot.sigHeight + a * obsSig.height;
    slot.sigSpeed = (1 - a) * slot.sigSpeed + a * Math.max(0, obsSig.speed);
    slot.sigSamples += a;
  }

  // Purely proprioceptive label for Memory Shelf cards (NO oracle regime names!)
  function describeGaitSlot(slot) {
    if (slot.sigSamples < 0.6) return 'Probing joints...';
    const r = slot.sigResp;
    const locked = r.map((v) => Math.abs(v) < 0.25);
    const flipped = r.map((v) => v < -0.30);
    let label = 'Healthy Stride';
    if (flipped[0] && flipped[1] && flipped[2] && flipped[3]) label = 'All-Flip Gait';
    else if (locked[2] && locked[3]) label = 'Front-Limp Hop';
    else if (locked[0] && locked[1]) label = 'Back-Drag Crawl';
    else if (flipped[0] || flipped[3]) label = 'Cross-Power Crawl';
    return `${label} (${Math.max(0, slot.bestScore).toFixed(2)} m/s)`;
  }

  // =========================================================================
  // Agent 1: Single Continuous Online Learner (Fair Strong Baseline, No Archive)
  // =========================================================================
  function createSingleLearner(seed) {
    const rng = createRng(seed || 42);
    let baseGait = createInitialGait(rng);
    let trialGait = baseGait.slice();
    let bestScore = -0.1;
    let phase = 0;

    const TRIAL_SEC = 0.90;
    let trialTimer = 0, trialStartX = 0, trialScrape = 0, trialPitch = 0, trialFrames = 0;
    let sigma = 0.55, initialized = false, lastSpeed = 0;

    return {
      name: 'Forgetful Crawler (Single Learner)',
      type: 'single',
      act(body) {
        if (!initialized) { trialStartX = body.comX; initialized = true; }
        phase = wrapAngle(phase + trialGait[6] * DT);
        body.phase = phase;
        return evalCPG(trialGait, phase);
      },
      observe(body, res) {
        trialTimer += DT; trialFrames += 1;
        if (res.bellyScrape) trialScrape += 1;
        trialPitch += Math.abs(res.torsoPitch);

        if (trialTimer >= TRIAL_SEC) {
          const score = scoreWindow(
            body.comX - trialStartX, trialTimer,
            trialScrape / Math.max(1, trialFrames), trialPitch / Math.max(1, trialFrames)
          );
          lastSpeed = (body.comX - trialStartX) / trialTimer;

          bestScore = bestScore * 0.84 + Math.min(bestScore, score) * 0.16;
          if (score > bestScore) {
            baseGait = trialGait.slice();
            bestScore = score;
            sigma = clamp(sigma * 0.82, 0.12, 0.85);
          } else {
            if (score < bestScore - 0.25) sigma = clamp(sigma * 1.32, 0.20, 0.95);
            else sigma = clamp(sigma * 1.06, 0.14, 0.85);
          }
          if (lastSpeed < -0.15 && rng() < 0.5) {
            trialGait = flipGaitPhase(perturbGait(baseGait, sigma, rng));
          } else {
            trialGait = perturbGait(baseGait, sigma, rng);
          }
          trialTimer = 0; trialStartX = body.comX; trialScrape = 0; trialPitch = 0; trialFrames = 0;
        }
      },
      getTelemetry() {
        return {
          surprise: 0, boredom: 0, probing: false, reconsolidating: false,
          activeIdx: 0, archiveSize: 1, responsibilities: [1],
          slots: [{ id: 0, color: '#64748b', gait: baseGait, bestScore, maturity: 0, sigResp: [1, 1, 1, 1], sigHeight: 0.55, sigSpeed: lastSpeed, sigSamples: 2 }],
          recalls: 0, spawns: 0, escapes: 0, sigma, lastSpeed, gait: trialGait,
        };
      },
    };
  }

  // =========================================================================
  // Agent 2: Soft Surprise + True Boredom Gait Memory (Soft-MOSAIC Locomotion)
  // =========================================================================
  const SLOT_COLORS = ['#3b82f6', '#ec4899', '#ef4444', '#f59e0b', '#a855f7', '#10b981'];

  function createMemoryLocomotionAgent(seed, opts) {
    const o = Object.assign({
      maxArchive: 6,
      beta: 4.0,
      surpriseTau: 0.78,
      surpriseSlope: 3.2,
      spawnThreshold: 0.68,
      spawnHoldTime: 0.90,
      enableBoredom: true,
    }, opts);

    const rng = createRng(seed || 42);
    const firstGait = createInitialGait(rng);
    const archive = [createGaitSlot(0, SLOT_COLORS[0], firstGait)];
    let responsibilities = [1.0];
    let activeIdx = 0;
    let prevTopIdx = 0;

    let surprise = 0, boredom = 0, highSurpriseTimer = 0;
    let reconsolidatingNow = false, recalls = 0, spawns = 0, escapes = 0;
    let lastRecallFlash = 0, lastReconFlash = 0;

    const obsSig = { resp: [0.85, 0.85, 0.85, 0.85], height: 0.56, speed: 0.0 };
    let prevAngles = [-1.57, 0.2, -1.57, -0.2];
    let prevTargets = [-1.57, 0.2, -1.57, -0.2];
    let probeTimer = 0, probeCooldown = 0;

    const TRIAL_SEC = 0.90;
    let trialTimer = 0, trialStartX = 0, trialScrape = 0, trialPitch = 0, trialFrames = 0;
    let trialGait = firstGait.slice(), trialIsCandidate = false, phase = 0, initialized = false;
    let lastSpeed = 0, sigma = 0.55;
    let stagX = 0, stagInit = false, wasBored = false;

    function pickTrialGait(slot) {
      if (slot.maturity > 0.70 && surprise < 0.28 && boredom < 0.30) {
        if (rng() < 0.80) {
          trialIsCandidate = false;
          sigma = 0.0;
          return slot.gait.slice();
        }
        trialIsCandidate = true;
        sigma = 0.14;
        return perturbGait(slot.gait, 0.14, rng);
      }
      const exploreAmp = clamp(
        0.18 + 0.50 * (1 - slot.maturity) + 0.55 * boredom + 0.22 * surprise,
        0.12, 0.95
      );
      sigma = exploreAmp;
      trialIsCandidate = true;
      if ((boredom > 0.55 || lastSpeed < -0.15) && rng() < 0.50) {
        return flipGaitPhase(perturbGait(slot.gait, exploreAmp * 1.1, rng));
      }
      return perturbGait(slot.gait, exploreAmp, rng);
    }

    return {
      name: 'Memory Crawler (Surprise + Boredom)',
      type: 'mosaic',
      archive,
      act(body) {
        if (!initialized) {
          trialStartX = body.comX; stagX = body.comX; stagInit = true; initialized = true;
          prevAngles = body.jointAngles.slice();
          prevTargets = body.jointTargets.slice();
        }
        lastRecallFlash = Math.max(0, lastRecallFlash - DT * 1.8);
        lastReconFlash = Math.max(0, lastReconFlash - DT * 1.5);
        probeCooldown = Math.max(0, probeCooldown - DT);

        if (probeTimer > 0) {
          probeTimer -= DT;
          const pt = body.t * 12.0;
          return [
            -1.55 + 0.55 * Math.sin(pt),
            0.55 * Math.sin(pt + 1.1),
            -1.55 + 0.55 * Math.cos(pt),
            0.55 * Math.cos(pt + 1.1),
          ];
        }

        phase = wrapAngle(phase + trialGait[6] * DT);
        body.phase = phase;
        return evalCPG(trialGait, phase);
      },
      observe(body, res) {
        // 1. Clean directional joint responsiveness: compare actual joint velocity dAct
        //    against commanded joint velocity dCmd -> +1 (healthy), 0 (locked/dead), -1 (inverted)!
        for (let j = 0; j < 4; j++) {
          const dCmd = wrapAngle(body.jointTargets[j] - prevTargets[j]);
          const dAct = wrapAngle(res.jointAngles[j] - prevAngles[j]);
          if (Math.abs(dCmd) > 0.012) {
            const ratio = clamp(dAct / dCmd, -1.2, 1.2);
            obsSig.resp[j] = 0.86 * obsSig.resp[j] + 0.14 * clamp(ratio, -1.0, 1.0);
          }
          prevAngles[j] = res.jointAngles[j];
          prevTargets[j] = body.jointTargets[j];
        }
        obsSig.height = 0.90 * obsSig.height + 0.10 * clamp(res.comY, 0.05, 0.9);
        obsSig.speed = 0.94 * obsSig.speed + 0.06 * clamp(res.vx, -1.5, 2.5);

        // 2. Score ALL archived gait memories on proprioception
        let minErr = 1e9, topIdx = 0;
        const rawErrs = new Array(archive.length);
        for (let i = 0; i < archive.length; i++) {
          const m = archive[i];
          const instantErr = computeSignatureMismatch(m, obsSig);
          m.matchErr = 0.84 * m.matchErr + 0.16 * instantErr;
          rawErrs[i] = m.matchErr;
          if (m.matchErr < minErr) { minErr = m.matchErr; topIdx = i; }
        }

        let sumExp = 0;
        const logits = rawErrs.map((e) => { const v = Math.exp(-o.beta * (e - minErr)); sumExp += v; return v; });
        responsibilities = logits.map((v) => v / Math.max(1e-9, sumExp));
        activeIdx = topIdx;

        // Instant Recall of a consolidated specialist gait (with 1.0s hysteresis so slots never chatter!)
        if (topIdx !== prevTopIdx && responsibilities[topIdx] > 0.72 && archive[topIdx].maturity > 0.45 && probeCooldown < 3.6) {
          recalls += 1;
          lastRecallFlash = 1.0;
          prevTopIdx = topIdx;
          trialGait = archive[topIdx].gait.slice();
          trialIsCandidate = false;
          trialTimer = 0; trialStartX = body.comX; trialScrape = 0; trialPitch = 0; trialFrames = 0;
          boredom = Math.max(0, boredom - 0.6);
        } else if (responsibilities[topIdx] > 0.78) {
          prevTopIdx = topIdx;
        }

        // 3. Soft Continuous Surprise S(t)
        const instantSurprise = 1 / (1 + Math.exp(-o.surpriseSlope * (minErr - o.surpriseTau)));
        surprise = 0.90 * surprise + 0.10 * instantSurprise;

        if (surprise > 0.60 && probeCooldown <= 0 && archive.length > 1) {
          probeTimer = 0.35;
          probeCooldown = 4.5;
        }

        // 4. True Boredom B(t)
        if (!stagInit) { stagX = body.comX; stagInit = true; }
        const progress = body.comX - stagX;
        reconsolidatingNow = false;

        if (o.enableBoredom) {
          if (progress < 0.25 && obsSig.speed < 0.28) {
            boredom = Math.min(1.0, boredom + DT * 0.24);
            if (boredom > 0.55) wasBored = true;
          } else if (progress >= 0.45) {
            if (wasBored) { escapes += 1; wasBored = false; }
            boredom = Math.max(0, boredom - DT * 0.65);
            stagX = 0.75 * stagX + 0.25 * body.comX;
          } else {
            boredom = Math.max(0, boredom - DT * 0.20);
            stagX = 0.96 * stagX + 0.04 * body.comX;
          }

          const topSlot = archive[topIdx];
          if (boredom > 0.55 && topSlot.maturity > 0.40 && obsSig.speed < 0.28) {
            reconsolidatingNow = true;
            lastReconFlash = 1.0;
            topSlot.maturity = Math.max(0.20, topSlot.maturity - DT * 0.40);
          }
        } else {
          boredom = 0;
        }

        // 5. Spawn new specialist slot on sustained Surprise when current top slot is consolidated
        if (surprise > o.spawnThreshold && archive[topIdx].maturity > 0.40) {
          highSurpriseTimer += DT;
        } else {
          highSurpriseTimer = Math.max(0, highSurpriseTimer - DT * 2.4);
        }

        if (highSurpriseTimer >= o.spawnHoldTime) {
          highSurpriseTimer = 0;
          const imm = archive.findIndex((m) => m.maturity < 0.30);
          const seedGait = perturbGait(archive[topIdx].gait, 0.42, rng);
          if (imm >= 0) {
            const fresh = createGaitSlot(archive[imm].id, archive[imm].color, seedGait);
            fresh.sigResp = obsSig.resp.slice(); fresh.sigHeight = obsSig.height; fresh.matchErr = 0.15;
            archive[imm] = fresh; activeIdx = imm;
          } else if (archive.length < o.maxArchive) {
            const nid = archive.length;
            const fresh = createGaitSlot(nid, SLOT_COLORS[nid % SLOT_COLORS.length], seedGait);
            fresh.sigResp = obsSig.resp.slice(); fresh.sigHeight = obsSig.height; fresh.matchErr = 0.15;
            archive.push(fresh); responsibilities.push(0.5);
            activeIdx = prevTopIdx = nid; spawns += 1;
          } else {
            let victim = 0, minUse = 1e12;
            for (let i = 0; i < archive.length; i++) if (i !== topIdx && archive[i].activeTime < minUse) { minUse = archive[i].activeTime; victim = i; }
            const fresh = createGaitSlot(archive[victim].id, archive[victim].color, seedGait);
            fresh.sigResp = obsSig.resp.slice(); fresh.sigHeight = obsSig.height; fresh.matchErr = 0.15;
            archive[victim] = fresh; activeIdx = prevTopIdx = victim; spawns += 1;
          }
          responsibilities = archive.map((_, i) => (i === activeIdx ? 0.85 : 0.15 / Math.max(1, archive.length - 1)));
          trialGait = archive[activeIdx].gait.slice();
          trialTimer = 0; trialStartX = body.comX; trialScrape = 0; trialPitch = 0; trialFrames = 0;
        }

        // 6. Update active slot's proprioceptive fingerprint — NEVER smear a settled slot during a surprise spike!
        const activeSlot = archive[activeIdx];
        if (responsibilities[activeIdx] > 0.45) activeSlot.activeTime += DT;
        const sigRate = (1 - 0.96 * activeSlot.maturity) * 0.12 + (reconsolidatingNow ? 0.04 : 0.001);
        if (probeTimer <= 0 && (surprise < 0.35 || activeSlot.maturity < 0.25)) {
          updateSignature(activeSlot, obsSig, sigRate);
        }

        // 7. Online Gait Policy Search
        if (probeTimer <= 0) {
          trialTimer += DT; trialFrames += 1;
          if (res.bellyScrape) trialScrape += 1;
          trialPitch += Math.abs(res.torsoPitch);

          if (trialTimer >= TRIAL_SEC) {
            const score = scoreWindow(
              body.comX - trialStartX, trialTimer,
              trialScrape / Math.max(1, trialFrames), trialPitch / Math.max(1, trialFrames)
            );
            lastSpeed = (body.comX - trialStartX) / trialTimer;
            activeSlot.trialsSeen += 1;

            if (activeSlot.maturity < 0.92 || reconsolidatingNow) {
              if (!trialIsCandidate) {
                activeSlot.bestScore = 0.70 * activeSlot.bestScore + 0.30 * score;
              } else if (score > activeSlot.bestScore) {
                activeSlot.gait = trialGait.slice();
                activeSlot.bestScore = score;
                activeSlot.sigSpeed = Math.max(activeSlot.sigSpeed, lastSpeed);
                if (score > 0.35 && activeSlot.trialsSeen >= 4) {
                  activeSlot.maturity = Math.min(1.0, activeSlot.maturity + 0.14);
                }
              } else if (activeSlot.maturity < 0.45) {
                activeSlot.bestScore = activeSlot.bestScore * 0.94 + score * 0.06;
              }
            }

            if (responsibilities[activeIdx] > 0.60 && rawErrs[activeIdx] < 0.55 && activeSlot.bestScore > 0.30 && activeSlot.trialsSeen >= 4 && !reconsolidatingNow) {
              activeSlot.maturity = Math.min(1.0, activeSlot.maturity + 0.12);
            }

            trialGait = pickTrialGait(activeSlot);
            trialTimer = 0; trialStartX = body.comX; trialScrape = 0; trialPitch = 0; trialFrames = 0;
          }
        }

        // 8. Deduplicate converged immature slots against mature specialists
        if (archive.length > 1) {
          for (let i = archive.length - 1; i >= 1; i--) {
            if (archive[i].maturity < 0.70 && archive[i].sigSamples > 1.2) {
              for (let j = 0; j < archive.length; j++) {
                if (i !== j && archive[j].maturity > 0.45) {
                  let rd = 0;
                  for (let k = 0; k < 4; k++) rd += Math.abs(archive[i].sigResp[k] - archive[j].sigResp[k]);
                  if (rd < 0.65) {
                    if (archive[i].bestScore > archive[j].bestScore) {
                      archive[j].gait = archive[i].gait.slice();
                      archive[j].bestScore = archive[i].bestScore;
                    }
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
        }
      },
      getTelemetry() {
        return {
          surprise, boredom, probing: probeTimer > 0, reconsolidating: reconsolidatingNow,
          activeIdx, archiveSize: archive.length, responsibilities: responsibilities.slice(),
          slots: archive, recalls, spawns, escapes, lastRecallFlash, lastReconFlash,
          sigma, lastSpeed, gait: trialGait,
        };
      },
    };
  }

  function getDefaultCurriculum() {
    return [
      { regimeIdx: 0, duration: 18, phase: 'Learn: Healthy Stride' },
      { regimeIdx: 1, duration: 22, phase: 'Learn: All Flipped' },
      { regimeIdx: 2, duration: 22, phase: 'Learn: Broken Front Leg' },
      { regimeIdx: 3, duration: 22, phase: 'Learn: Broken Back Leg' },
      { regimeIdx: 4, duration: 22, phase: 'Learn: Heavy + Cross-Flip' },
      // Pop-Quiz Recall Phase: revisit injuries & inverted bodies!
      { regimeIdx: 1, duration: 15, phase: 'Recall: All Flipped' },
      { regimeIdx: 2, duration: 15, phase: 'Recall: Broken Front Leg' },
      { regimeIdx: 3, duration: 15, phase: 'Recall: Broken Back Leg' },
      { regimeIdx: 4, duration: 15, phase: 'Recall: Heavy + Cross-Flip' },
      { regimeIdx: 0, duration: 14, phase: 'Recall: Healthy Stride' },
    ];
  }

  const API = {
    DT, L_TORSO, L_THIGH, L_SHIN, FOOT_R, TORSO_R,
    makeRegimes, createRng, createBody, stepBody,
    createSingleLearner, createMemoryLocomotionAgent,
    describeGaitSlot, getDefaultCurriculum,
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = API;
  } else {
    global.LocoSim = API;
  }
})(typeof window !== 'undefined' ? window : globalThis);
