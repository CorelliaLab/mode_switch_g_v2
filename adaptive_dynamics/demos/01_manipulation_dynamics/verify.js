// Headless verification benchmark for Demo 01: 2D Manipulation Sandbox
// Compares Soft-Surprise Memory (Soft-MOSAIC) vs Single-Fast Continuous Learner vs Oracle
// across the Coach Curriculum (Learn Phase -> Pop-Quiz Recall Phase), with & without gusts.

const Sim = require('./sim.js');

function runCurriculum(seed, enableGusts) {
  const regimes = Sim.makeRegimes();
  const curriculum = Sim.getDefaultCurriculum();

  // Give each agent identical hazard layouts & goal sequences
  const tasksA = Sim.createTaskStream(seed);
  const tasksB = Sim.createTaskStream(seed);
  const tasksO = Sim.createTaskStream(seed);
  const gustRng = Sim.createRng(seed + 9999);

  const initGoal = tasksA.nextGoal(-0.55, 0.05);
  tasksB.nextGoal(-0.55, 0.05);
  tasksO.nextGoal(-0.55, 0.05);

  const wMosaic = Sim.createWorld(tasksA.hazards, initGoal);
  const wSingle = Sim.createWorld(tasksB.hazards, initGoal);
  const wOracle = Sim.createWorld(tasksO.hazards, initGoal);

  const aMosaic = Sim.createSoftMosaicAgent();
  const aSingle = Sim.createSingleFastAgent();
  const aOracle = Sim.createOracleAgent();

  const stats = {
    mosaic: { learnGoals: 0, learnCrashes: 0, recallGoals: 0, recallCrashes: 0, recalls: 0, spawns: 0, archiveSize: 0 },
    single: { learnGoals: 0, learnCrashes: 0, recallGoals: 0, recallCrashes: 0 },
    oracle: { learnGoals: 0, learnCrashes: 0, recallGoals: 0, recallCrashes: 0 },
  };

  let gustTimer = 0;
  let gustObj = [0, 0];
  let gustAg = [0, 0];

  for (let segIdx = 0; segIdx < curriculum.length; segIdx++) {
    const seg = curriculum[segIdx];
    const regime = regimes[seg.regimeIdx];
    const isRecall = seg.phase.startsWith('Recall:');
    aOracle.setRegime(regime);

    const steps = Math.round(seg.duration / Sim.DT);
    for (let s = 0; s < steps; s++) {
      // Optional random 0.35s gusts roughly every ~7s
      if (enableGusts) {
        if (gustTimer > 0) {
          gustTimer -= Sim.DT;
          if (gustTimer <= 0) {
            gustObj = [0, 0];
            gustAg = [0, 0];
          }
        } else if (gustRng() < Sim.DT / 7.5) {
          gustTimer = 0.35;
          const ang = gustRng() * Math.PI * 2;
          gustObj = [Math.cos(ang) * 4.5, Math.sin(ang) * 4.5];
          gustAg = [Math.cos(ang + 1.1) * 4.0, Math.sin(ang + 1.1) * 4.0];
        }
      }

      // Step all three agents on identical regime & gusts
      const pairs = [
        ['mosaic', aMosaic, wMosaic, tasksA.nextGoal],
        ['single', aSingle, wSingle, tasksB.nextGoal],
        ['oracle', aOracle, wOracle, tasksO.nextGoal],
      ];
      for (const [key, agent, world, nextGoal] of pairs) {
        const preVqx = world.vqx, preVqy = world.vqy;
        const prePx = world.px, prePy = world.py, preVpx = world.vpx, preVpy = world.vpy;
        const u = agent.act(world);
        const res = Sim.stepWorld(world, regime, u, gustObj, gustAg, nextGoal);
        agent.observe({
          ux: u[0], uy: u[1],
          vqx: preVqx, vqy: preVqy,
          px: prePx, py: prePy,
          vpx: preVpx, vpy: preVpy,
          fn: res.fn, nx: res.nx, ny: res.ny,
          aqx: res.aqx, aqy: res.aqy,
          apx: res.apx, apy: res.apy,
        });
        if (res.scored) {
          if (isRecall) stats[key].recallGoals += 1;
          else stats[key].learnGoals += 1;
        }
        if (res.crashed) {
          if (isRecall) stats[key].recallCrashes += 1;
          else stats[key].learnCrashes += 1;
        }
      }
    }
  }

  const tel = aMosaic.getTelemetry();
  stats.mosaic.recalls = tel.recalls;
  stats.mosaic.spawns = tel.spawns;
  stats.mosaic.archiveSize = tel.archiveSize;
  return stats;
}

function summarize(label, enableGusts, nSeeds) {
  const acc = {
    mosaic: { learnGoals: 0, learnCrashes: 0, recallGoals: 0, recallCrashes: 0, recalls: 0, spawns: 0, archiveSize: 0 },
    single: { learnGoals: 0, learnCrashes: 0, recallGoals: 0, recallCrashes: 0 },
    oracle: { learnGoals: 0, learnCrashes: 0, recallGoals: 0, recallCrashes: 0 },
  };
  for (let s = 1; s <= nSeeds; s++) {
    const r = runCurriculum(100 + s, enableGusts);
    for (const k of ['mosaic', 'single', 'oracle']) {
      for (const f of Object.keys(acc[k])) acc[k][f] += r[k][f] / nSeeds;
    }
  }
  console.log(`\n=== ${label} (${nSeeds} seeds) ===`);
  for (const k of ['mosaic', 'single', 'oracle']) {
    const a = acc[k];
    const extra = k === 'mosaic'
      ? ` | archive=${a.archiveSize.toFixed(1)}, spawns=${a.spawns.toFixed(1)}, recalls=${a.recalls.toFixed(1)}`
      : '';
    console.log(
      `${k.padEnd(7)} | Learn: goals=${a.learnGoals.toFixed(2)}, crashes=${a.learnCrashes.toFixed(2)} ` +
      `| Recall: goals=${a.recallGoals.toFixed(2)}, crashes=${a.recallCrashes.toFixed(2)}${extra}`
    );
  }
}

summarize('NO GUSTS', false, 8);
summarize('WITH RANDOM 0.35s GUSTS', true, 8);
