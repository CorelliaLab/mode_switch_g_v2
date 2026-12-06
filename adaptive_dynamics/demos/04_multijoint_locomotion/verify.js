// Headless verification benchmark for Demo 04: Multi-Joint 2D Articulated Locomotion
// Checks:
//  1. Per-regime gait discovery (does online learning genuinely discover forward gaits on all 5 regimes?)
//  2. Full 10-stage Coach Curriculum (Learn Phase -> Pop-Quiz Recall Phase) comparing:
//     Memory Crawler (Surprise + Boredom) vs Forgetful Crawler (Single Continuous Learner)

const Sim = require('./sim.js');

function testPerRegimeLearning() {
  const regimes = Sim.makeRegimes();
  console.log('=== TEST 1: PER-REGIME ONLINE GAIT DISCOVERY (22s from scratch, 5 seeds) ===');
  for (let r = 0; r < regimes.length; r++) {
    let earlySpeed = 0, lateSpeed = 0;
    for (let s = 1; s <= 5; s++) {
      const b = Sim.createBody(0);
      const a = Sim.createMemoryLocomotionAgent(100 + s);
      let xEarly = 0, xMid = 0;
      for (let i = 0; i < 22 * 60; i++) {
        const u = a.act(b);
        const res = Sim.stepBody(b, regimes[r], u, 0);
        a.observe(b, res);
        if (i === 3 * 60) xEarly = b.comX;
        if (i === 14 * 60) xMid = b.comX;
      }
      earlySpeed += xEarly / 3.0 / 5;
      lateSpeed += (b.comX - xMid) / 8.0 / 5;
    }
    console.log(
      `${regimes[r].short.padEnd(14)} | first 3s speed: ${earlySpeed.toFixed(2)} m/s -> final 8s speed: ${lateSpeed.toFixed(2)} m/s`
    );
  }
}

function runCurriculum(seed, enableGusts) {
  const regimes = Sim.makeRegimes();
  const curriculum = Sim.getDefaultCurriculum();
  const gustRng = Sim.createRng(seed + 777);

  const bMem = Sim.createBody(0);
  const bSin = Sim.createBody(0);
  const aMem = Sim.createMemoryLocomotionAgent(seed);
  const aSin = Sim.createSingleLearner(seed);

  let learnDistMem = 0, recallDistMem = 0;
  let learnDistSin = 0, recallDistSin = 0;
  let first5sRecallMem = 0, first5sRecallSin = 0;
  let gustTimer = 0, gustX = 0;

  for (const seg of curriculum) {
    const regime = regimes[seg.regimeIdx];
    const isRecall = seg.phase.startsWith('Recall:');
    const startMem = bMem.comX, startSin = bSin.comX;
    let x5Mem = startMem, x5Sin = startSin;

    const steps = Math.round(seg.duration / Sim.DT);
    for (let i = 0; i < steps; i++) {
      if (enableGusts) {
        if (gustTimer > 0) { gustTimer -= Sim.DT; if (gustTimer <= 0) gustX = 0; }
        else if (gustRng() < Sim.DT / 7.0) { gustTimer = 0.35; gustX = (gustRng() < 0.5 ? -1 : 1) * 5.5; }
      }
      const uM = aMem.act(bMem);
      const rM = Sim.stepBody(bMem, regime, uM, gustX);
      aMem.observe(bMem, rM);

      const uS = aSin.act(bSin);
      const rS = Sim.stepBody(bSin, regime, uS, gustX);
      aSin.observe(bSin, rS);

      if (i === 5 * 60) {
        x5Mem = bMem.comX;
        x5Sin = bSin.comX;
      }
    }
    const dM = bMem.comX - startMem;
    const dS = bSin.comX - startSin;
    if (isRecall) {
      recallDistMem += dM;
      recallDistSin += dS;
      first5sRecallMem += (x5Mem - startMem);
      first5sRecallSin += (x5Sin - startSin);
    } else {
      learnDistMem += dM;
      learnDistSin += dS;
    }
  }

  const tel = aMem.getTelemetry();
  return {
    learnDistMem, recallDistMem, first5sRecallMem,
    learnDistSin, recallDistSin, first5sRecallSin,
    archiveSize: tel.archiveSize, recalls: tel.recalls, spawns: tel.spawns, escapes: tel.escapes,
  };
}

testPerRegimeLearning();

for (const [label, gusts] of [['NO GUSTS', false], ['WITH 0.35s GUSTS', true]]) {
  const n = 8;
  const acc = { learnDistMem: 0, recallDistMem: 0, first5sRecallMem: 0, learnDistSin: 0, recallDistSin: 0, first5sRecallSin: 0, archiveSize: 0, recalls: 0, spawns: 0, escapes: 0 };
  for (let s = 1; s <= n; s++) {
    const r = runCurriculum(200 + s, gusts);
    for (const k of Object.keys(acc)) acc[k] += r[k] / n;
  }
  console.log(`\n=== TEST 2: FULL CURRICULUM — ${label} (${n} seeds) ===`);
  console.log(`Memory Crawler    | Learn: ${acc.learnDistMem.toFixed(1)}m | Recall: ${acc.recallDistMem.toFixed(1)}m (first 5s/switch: ${acc.first5sRecallMem.toFixed(1)}m) | slots=${acc.archiveSize.toFixed(1)}, recalls=${acc.recalls.toFixed(1)}, escapes=${acc.escapes.toFixed(1)}`);
  console.log(`Forgetful Crawler | Learn: ${acc.learnDistSin.toFixed(1)}m | Recall: ${acc.recallDistSin.toFixed(1)}m (first 5s/switch: ${acc.first5sRecallSin.toFixed(1)}m)`);
}
