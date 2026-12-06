// Headless verification for Demo 03: True Boredom + Reconsolidation
// Test 1: EXACT Surprise-Limbo Jitter Trap from user's screenshot #2!
// Test 2: Zero-Surprise Corner Trap from user's screenshot #1!
// Test 3: Full 10-Stage Coach Curriculum (8 seeds)

const Sim = require('./sim.js');

function runTrapTest(trapType, mode) {
  const regimes = Sim.makeRegimes();
  const regime = trapType === 'limbo' ? regimes[1] : regimes[0]; // Crooked +68° for limbo, Normal for corner
  const tasks = Sim.createTaskStream(104);
  const w = Sim.createWorld(tasks.hazards, { x: 0.78, y: -0.50 });
  const agent = Sim.createSoftMosaicAgent({ mode });
  if (trapType === 'limbo') Sim.applyLimboJitterTrap(w, agent);
  else Sim.applyCornerTrap(w);

  const startPx = w.px, startPy = w.py;
  let maxBoredom = 0, firstGoal = null;
  for (let i = 0; i < 16 * 60; i++) {
    const preVqx = w.vqx, preVqy = w.vqy, prePx = w.px, prePy = w.py, preVpx = w.vpx, preVpy = w.vpy;
    const u = agent.act(w);
    const res = Sim.stepWorld(w, regime, u, [0, 0], [0, 0], tasks.nextGoal);
    agent.observe({
      ux: u[0], uy: u[1], vqx: preVqx, vqy: preVqy, px: prePx, py: prePy, vpx: preVpx, vpy: preVpy,
      fn: res.fn, nx: res.nx, ny: res.ny, aqx: res.aqx, aqy: res.aqy, apx: res.apx, apy: res.apy,
      goalHold: w.goalHold, scored: res.scored,
    });
    const tel = agent.getTelemetry();
    if (tel.boredom > maxBoredom) maxBoredom = tel.boredom;
    if (res.scored && firstGoal === null) firstGoal = (i * Sim.DT).toFixed(2) + 's';
  }
  const tel = agent.getTelemetry();
  return {
    goals: w.goalsScored,
    firstGoal: firstGoal || 'STUCK',
    crashes: w.crashes,
    endModel: Sim.describeLearnedModel({ ...agent.getActiveModel(), contactSamples: 20, motionSamples: 60 }),
    maxBoredom: (maxBoredom * 100).toFixed(0) + '%',
    reconsolidations: tel.reconsolidations,
    escapes: tel.escapes,
    moved: Math.hypot(w.px - startPx, w.py - startPy).toFixed(2),
  };
}

console.log('=== TEST 1: EXACT SURPRISE-LIMBO JITTER TRAP (Screenshot #2, 16s) ===');
console.log('Demo 02 (Legacy Boredom)   :', runTrapTest('limbo', 'demo02'));
console.log('Demo 03 (True Boredom+Rec) :', runTrapTest('limbo', 'demo03'));

console.log('\n=== TEST 2: ZERO-SURPRISE CORNER TRAP (Screenshot #1, 16s) ===');
console.log('Demo 02 (Legacy Boredom)   :', runTrapTest('corner', 'demo02'));
console.log('Demo 03 (True Boredom+Rec) :', runTrapTest('corner', 'demo03'));

// Test 3: Full 10-stage curriculum across 8 seeds
function runCurriculum(seed) {
  const regimes = Sim.makeRegimes();
  const curriculum = Sim.getDefaultCurriculum();
  const t3 = Sim.createTaskStream(seed), t2 = Sim.createTaskStream(seed), tS = Sim.createTaskStream(seed);
  const g0 = t3.nextGoal(-0.58, 0); t2.nextGoal(-0.58, 0); tS.nextGoal(-0.58, 0);

  const w3 = Sim.createWorld(t3.hazards, g0), w2 = Sim.createWorld(t2.hazards, g0), wS = Sim.createWorld(tS.hazards, g0);
  const a3 = Sim.createSoftMosaicAgent({ mode: 'demo03' });
  const a2 = Sim.createSoftMosaicAgent({ mode: 'demo02' });
  const aS = Sim.createSingleFastAgent();

  const stats = {
    demo03: { learnG: 0, learnC: 0, recallG: 0, recallC: 0, escapes: 0, recons: 0 },
    demo02: { learnG: 0, learnC: 0, recallG: 0, recallC: 0, escapes: 0 },
    single: { learnG: 0, learnC: 0, recallG: 0, recallC: 0 },
  };

  for (const seg of curriculum) {
    const regime = regimes[seg.regimeIdx];
    const isRecall = seg.phase.startsWith('Recall:');
    const steps = Math.round(seg.duration / Sim.DT);
    for (let s = 0; s < steps; s++) {
      for (const [k, agent, w, nextGoal] of [
        ['demo03', a3, w3, t3.nextGoal],
        ['demo02', a2, w2, t2.nextGoal],
        ['single', aS, wS, tS.nextGoal],
      ]) {
        const preVqx = w.vqx, preVqy = w.vqy, prePx = w.px, prePy = w.py, preVpx = w.vpx, preVpy = w.vpy;
        const u = agent.act(w);
        const res = Sim.stepWorld(w, regime, u, [0, 0], [0, 0], nextGoal);
        agent.observe({
          ux: u[0], uy: u[1], vqx: preVqx, vqy: preVqy, px: prePx, py: prePy, vpx: preVpx, vpy: preVpy,
          fn: res.fn, nx: res.nx, ny: res.ny, aqx: res.aqx, aqy: res.aqy, apx: res.apx, apy: res.apy,
          goalHold: w.goalHold, scored: res.scored,
        });
        if (res.scored) { if (isRecall) stats[k].recallG++; else stats[k].learnG++; }
        if (res.crashed) { if (isRecall) stats[k].recallC++; else stats[k].learnC++; }
      }
    }
  }
  stats.demo03.escapes = a3.getTelemetry().escapes;
  stats.demo03.recons = a3.getTelemetry().reconsolidations;
  stats.demo02.escapes = a2.getTelemetry().escapes;
  return stats;
}

const nSeeds = 8;
const acc = {
  demo03: { learnG: 0, learnC: 0, recallG: 0, recallC: 0, escapes: 0, recons: 0 },
  demo02: { learnG: 0, learnC: 0, recallG: 0, recallC: 0, escapes: 0 },
  single: { learnG: 0, learnC: 0, recallG: 0, recallC: 0 },
};
for (let s = 1; s <= nSeeds; s++) {
  const r = runCurriculum(100 + s);
  for (const k of ['demo03', 'demo02', 'single']) {
    for (const f of Object.keys(acc[k])) acc[k][f] += r[k][f] / nSeeds;
  }
}
console.log(`\n=== TEST 3: FULL CURRICULUM (${nSeeds} seeds) ===`);
for (const k of ['demo03', 'demo02', 'single']) {
  const a = acc[k];
  const extra = k === 'demo03' ? ` | escapes=${a.escapes.toFixed(1)}, reconsolidations=${a.recons.toFixed(1)}` : k === 'demo02' ? ` | escapes=${a.escapes.toFixed(1)}` : '';
  console.log(`${k.padEnd(7)} | Learn: goals=${a.learnG.toFixed(2)}, crashes=${a.learnC.toFixed(2)} | Recall: goals=${a.recallG.toFixed(2)}, crashes=${a.recallC.toFixed(2)}${extra}`);
}
