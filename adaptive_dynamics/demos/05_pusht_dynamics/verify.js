'use strict';

const Sim = require('./sim.js');

function runSingleRegime(agentType, regimeIdx, durationSec, seed) {
  const world = Sim.createWorld(seed, regimeIdx);
  const agent = Sim.createAgent(agentType);
  const steps = Math.round(durationSec / Sim.DT);

  let iouSum = 0;
  let stemPushes = 0;
  let barPushes = 0;

  for (let s = 0; s < steps; s++) {
    const obs = Sim.stepEpisode(world, agent, Sim.DT);
    iouSum += world.iou;
    if (obs.inContact) {
      if (agent.chosenPatchIdx >= 7) stemPushes++;
      else barPushes++;
    }
  }

  const desc = Sim.describeModel(agent.blendedModel);
  const totalContact = stemPushes + barPushes;
  return {
    goals: world.goalsScored,
    meanIoU: iouSum / steps,
    cxHat: desc.cxHat,
    cyHat: desc.cyHat,
    stemFrac: totalContact > 0 ? stemPushes / totalContact : 0,
    slots: agent.slots.length,
    summary: desc.summary,
  };
}

function runCurriculum(agentType, seed, withGusts) {
  const learnOrder = [0, 1, 2, 3, 4];
  const recallOrder = [2, 4, 1, 3, 0];
  const learnDur = 24.0;
  const recallDur = 20.0;

  const world = Sim.createWorld(seed, learnOrder[0]);
  const agent = Sim.createAgent(agentType);
  const gustRng = (function (s) {
    let a = s >>> 0;
    return () => {
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  })(seed * 1337 + 7);

  let learnGoals = 0;
  let recallGoals = 0;
  let recallEarlyIoUSum = 0;
  let recallEarlySteps = 0;
  let nextGustAt = withGusts ? 5.0 + gustRng() * 5.0 : Infinity;

  // Learn phase
  for (let idx = 0; idx < learnOrder.length; idx++) {
    Sim.setRegime(world, learnOrder[idx]);
    const prevGoals = world.goalsScored;
    const steps = Math.round(learnDur / Sim.DT);
    for (let s = 0; s < steps; s++) {
      if (world.time >= nextGustAt) {
        Sim.triggerGust(world);
        nextGustAt = world.time + 7.5 + gustRng() * 6.0;
      }
      Sim.stepEpisode(world, agent, Sim.DT);
    }
    learnGoals += world.goalsScored - prevGoals;
  }

  // Recall phase
  for (let idx = 0; idx < recallOrder.length; idx++) {
    Sim.setRegime(world, recallOrder[idx]);
    const prevGoals = world.goalsScored;
    const steps = Math.round(recallDur / Sim.DT);
    const earlyLimit = Math.round(6.0 / Sim.DT);
    for (let s = 0; s < steps; s++) {
      if (world.time >= nextGustAt) {
        Sim.triggerGust(world);
        nextGustAt = world.time + 7.5 + gustRng() * 6.0;
      }
      Sim.stepEpisode(world, agent, Sim.DT);
      if (s < earlyLimit) {
        recallEarlyIoUSum += world.iou;
        recallEarlySteps++;
      }
    }
    recallGoals += world.goalsScored - prevGoals;
  }

  return {
    learnGoals,
    recallGoals,
    totalGoals: learnGoals + recallGoals,
    recallEarlyIoU: recallEarlyIoUSum / Math.max(1, recallEarlySteps),
    slots: agent.slots.length,
    spawns: agent.spawns,
    recalls: agent.recalls,
    reconsolidations: agent.reconsolidations,
  };
}

function runStaleReconsolidationTest(seed) {
  // Put agent with a deliberately WRONG locked memory (Heavy Bar physics) onto Heavy Stem world,
  // with maxSlots = 1 so it MUST thaw & reconsolidate the stale slot to succeed!
  const world = Sim.createWorld(seed, 2); // Heavy Stem (pivot y = -0.265)
  const agent = Sim.createAgent('soft_mosaic', { maxSlots: 1 });
  const wrongOracle = Sim.createOracleModel(Sim.REGIMES[1]); // Heavy Bar (pivot y = +0.165)
  const slot = agent.slots[0];
  slot.Bx = wrongOracle.Bx.slice();
  slot.By = wrongOracle.By.slice();
  slot.Gx = wrongOracle.Gx.slice();
  slot.Gy = wrongOracle.Gy.slice();
  slot.Gw = wrongOracle.Gw.slice();
  slot.muX = wrongOracle.muX;
  slot.muY = wrongOracle.muY;
  slot.muW = wrongOracle.muW;
  slot.maturity = 0.96; // Locked!
  slot.PG = [0.15, 0, 0, 0, 0.15, 0, 0, 0, 0.5];
  agent.blendedModel = Sim.createOracleModel(Sim.REGIMES[1]);

  const steps = Math.round(28.0 / Sim.DT);
  for (let s = 0; s < steps; s++) {
    Sim.stepEpisode(world, agent, Sim.DT);
  }
  const desc = Sim.describeModel(agent.blendedModel);
  return {
    goals: world.goalsScored,
    finalMaturity: slot.maturity,
    reconsolidations: agent.reconsolidations,
    cyHat: desc.cyHat,
    summary: desc.summary,
  };
}

// ==================== Run All Benchmarks ====================
console.log('=== 1. PER-REGIME PERFORMANCE & EMERGENT PHYSICS/STRATEGY (30s, 5 seeds) ===');
const perSeeds = [101, 202, 303, 404, 505];
for (let r = 0; r < Sim.REGIMES.length; r++) {
  const reg = Sim.REGIMES[r];
  let oG = 0, sfG = 0, smG = 0;
  let oStem = 0, smStem = 0, smCy = 0, smCx = 0;
  for (const seed of perSeeds) {
    const o = runSingleRegime('oracle', r, 30.0, seed);
    const sf = runSingleRegime('single_fast', r, 30.0, seed);
    const sm = runSingleRegime('soft_mosaic', r, 30.0, seed);
    oG += o.goals; sfG += sf.goals; smG += sm.goals;
    oStem += o.stemFrac; smStem += sm.stemFrac;
    smCy += sm.cyHat; smCx += sm.cxHat;
  }
  const n = perSeeds.length;
  console.log(
    `Regime ${r} (${reg.shortName.padEnd(16)}): ` +
    `Oracle=${(oG / n).toFixed(2)} | SingleFast=${(sfG / n).toFixed(2)} | SoftMOSAIC=${(smG / n).toFixed(2)} goals | ` +
    `TruePivot=(${reg.pivot[0].toFixed(2)},${reg.pivot[1].toFixed(2)}) Learned=(${(smCx / n).toFixed(2)},${(smCy / n).toFixed(2)}) | ` +
    `StemPush%: Oracle=${Math.round((oStem / n) * 100)}% SM=${Math.round((smStem / n) * 100)}%`
  );
}

console.log('\n=== 2. 5-REGIME LEARN + RECALL CURRICULUM (8 seeds, 24s learn / 20s recall each) ===');
const currSeeds = [11, 22, 33, 44, 55, 66, 77, 88];
for (const withGusts of [false, true]) {
  console.log(withGusts ? '\n-- WITH 0.35s RANDOM GUSTS --' : '\n-- NO GUSTS --');
  for (const type of ['oracle', 'single_fast', 'soft_mosaic']) {
    let lg = 0, rg = 0, ei = 0, sl = 0, rc = 0, rec = 0;
    for (const seed of currSeeds) {
      const res = runCurriculum(type, seed, withGusts);
      lg += res.learnGoals;
      rg += res.recallGoals;
      ei += res.recallEarlyIoU;
      sl += res.slots;
      rc += res.recalls;
      rec += res.reconsolidations;
    }
    const n = currSeeds.length;
    console.log(
      `${type.padEnd(12)}: Learn=${(lg / n).toFixed(2)} | Recall=${(rg / n).toFixed(2)} | Total=${((lg + rg) / n).toFixed(2)} | ` +
      `EarlyRecallIoU=${Math.round((ei / n) * 100)}% | Slots=${(sl / n).toFixed(1)} Recalls=${(rc / n).toFixed(1)} Recon=${(rec / n).toFixed(1)}`
    );
  }
}

console.log('\n=== 3. STALE LOCKED MEMORY RECONSOLIDATION TEST (Heavy Bar locked on Heavy Stem) ===');
for (const seed of [101, 202, 303]) {
  const r = runStaleReconsolidationTest(seed);
  console.log(`Seed ${seed}: Goals=${r.goals} | Recon=${r.reconsolidations} | Learned cy=${r.cyHat.toFixed(2)} (true -0.27) | ${r.summary}`);
}
