// Headless verification for Demo 02: Surprise + Boredom Meter
// Test 1: Exact Stuck-Trap Escape Test (reproducing user's screenshot state!)
// Test 2: Full 10-stage Coach Curriculum (Boredom ON vs No-Boredom Demo 01 vs Single-Fast)

const Sim = require('./sim.js');

function testStuckTrap() {
  const regimes = Sim.makeRegimes();
  const normal = regimes[0];

  function runTrap(enableBoredom) {
    const tasks = Sim.createTaskStream(104);
    const w = Sim.createWorld(tasks.hazards, { x: 0.78, y: -0.50 });
    Sim.applyStuckTrap(w);
    const agent = Sim.createSoftMosaicAgent({ enableBoredom });
    let maxBoredom = 0;
    let firstGoalTime = null;

    for (let i = 0; i < 15 * 60; i++) {
      const preVqx = w.vqx, preVqy = w.vqy, prePx = w.px, prePy = w.py, preVpx = w.vpx, preVpy = w.vpy;
      const u = agent.act(w);
      const res = Sim.stepWorld(w, normal, u, [0, 0], [0, 0], tasks.nextGoal);
      agent.observe({
        ux: u[0], uy: u[1], vqx: preVqx, vqy: preVqy, px: prePx, py: prePy, vpx: preVpx, vpy: preVpy,
        fn: res.fn, nx: res.nx, ny: res.ny, aqx: res.aqx, aqy: res.aqy, apx: res.apx, apy: res.apy,
        goalHold: w.goalHold, scored: res.scored,
      });
      const tel = agent.getTelemetry();
      if (tel.boredom > maxBoredom) maxBoredom = tel.boredom;
      if (res.scored && firstGoalTime === null) firstGoalTime = (i * Sim.DT).toFixed(2) + 's';
    }
    return {
      escapedDist: Math.hypot(w.px - (-0.22), w.py - (-Sim.OBJ_LIM_Y + 0.01)).toFixed(2),
      goals: w.goalsScored,
      crashes: w.crashes,
      firstGoalTime: firstGoalTime || 'STUCK',
      maxBoredom: (maxBoredom * 100).toFixed(0) + '%',
      escapes: agent.getTelemetry().escapes,
    };
  }

  console.log('=== TEST 1: EXACT SCREENSHOT STUCK-TRAP (15s window) ===');
  console.log('Demo 01 (No Boredom)   :', runTrap(false));
  console.log('Demo 02 (With Boredom) :', runTrap(true));
}

function runCurriculum(seed) {
  const regimes = Sim.makeRegimes();
  const curriculum = Sim.getDefaultCurriculum();
  const tB = Sim.createTaskStream(seed), tN = Sim.createTaskStream(seed), tS = Sim.createTaskStream(seed);
  const g0 = tB.nextGoal(-0.58, 0); tN.nextGoal(-0.58, 0); tS.nextGoal(-0.58, 0);

  const wBored = Sim.createWorld(tB.hazards, g0);
  const wNoBored = Sim.createWorld(tN.hazards, g0);
  const wSingle = Sim.createWorld(tS.hazards, g0);

  const aBored = Sim.createSoftMosaicAgent({ enableBoredom: true });
  const aNoBored = Sim.createSoftMosaicAgent({ enableBoredom: false });
  const aSingle = Sim.createSingleFastAgent();

  const stats = {
    bored: { learnG: 0, learnC: 0, recallG: 0, recallC: 0, escapes: 0 },
    nobored: { learnG: 0, learnC: 0, recallG: 0, recallC: 0 },
    single: { learnG: 0, learnC: 0, recallG: 0, recallC: 0 },
  };

  for (const seg of curriculum) {
    const regime = regimes[seg.regimeIdx];
    const isRecall = seg.phase.startsWith('Recall:');
    const steps = Math.round(seg.duration / Sim.DT);
    for (let s = 0; s < steps; s++) {
      for (const [k, agent, w, nextGoal] of [
        ['bored', aBored, wBored, tB.nextGoal],
        ['nobored', aNoBored, wNoBored, tN.nextGoal],
        ['single', aSingle, wSingle, tS.nextGoal],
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
  stats.bored.escapes = aBored.getTelemetry().escapes;
  return stats;
}

testStuckTrap();

const nSeeds = 8;
const acc = {
  bored: { learnG: 0, learnC: 0, recallG: 0, recallC: 0, escapes: 0 },
  nobored: { learnG: 0, learnC: 0, recallG: 0, recallC: 0 },
  single: { learnG: 0, learnC: 0, recallG: 0, recallC: 0 },
};
for (let s = 1; s <= nSeeds; s++) {
  const r = runCurriculum(100 + s);
  for (const k of ['bored', 'nobored', 'single']) {
    for (const f of Object.keys(acc[k])) acc[k][f] += r[k][f] / nSeeds;
  }
}
console.log(`\n=== TEST 2: FULL CURRICULUM (${nSeeds} seeds) ===`);
for (const k of ['bored', 'nobored', 'single']) {
  const a = acc[k];
  const extra = k === 'bored' ? ` | boredomEscapes=${a.escapes.toFixed(1)}` : '';
  console.log(`${k.padEnd(8)} | Learn: goals=${a.learnG.toFixed(2)}, crashes=${a.learnC.toFixed(2)} | Recall: goals=${a.recallG.toFixed(2)}, crashes=${a.recallC.toFixed(2)}${extra}`);
}
