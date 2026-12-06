'use strict';

const Sim = require('./sim.js');

function runDevelopmentalArc(seed, coachSec) {
  const world = Sim.createWorld(seed, 0); // start on Normal T
  const agent = Sim.createAgent({ seed: seed * 17 + 3, coachActive: coachSec > 0 });

  const checkpoints = [15, 30, 60, 90];
  const stats = {};
  let prevGoals = 0;
  let prevUnintendedBumps = 0;
  let unintendedBumps = 0;

  const totalSteps = Math.round(90 / Sim.DT);
  for (let s = 1; s <= totalSteps; s++) {
    const t = s * Sim.DT;

    // Turn Coach OFF cleanly once coachSec elapses
    if (coachSec > 0 && agent.coachActive && t >= coachSec) {
      agent.coachActive = false;
      agent.behaviorMode = 'skill';
    }

    // Switch physics regime at t=60s to Heavy Stem to verify skills transfer across dynamics!
    if (Math.abs(t - 60.0) < Sim.DT * 0.5) {
      Sim.setRegime(world, 2); // Heavy Stem (pivot y = -0.265)
    }

    const wasRouting = agent.behaviorMode === 'skill' && agent.plannedPath.length > 1;
    const obs = Sim.stepEpisode(world, agent, Sim.DT);
    if (wasRouting && obs.inContact) unintendedBumps++;

    for (const cp of checkpoints) {
      if (Math.abs(t - cp) < Sim.DT * 0.5) {
        const desc = Sim.describeModel(agent.blendedModel);
        stats[cp] = {
          goalsInWindow: world.goalsScored - prevGoals,
          totalGoals: world.goalsScored,
          affs: agent.affordances.length,
          ltm: agent.ltmCount,
          solidCells: agent.mappedSolidCells,
          routingBumps: unintendedBumps - prevUnintendedBumps,
          slots: agent.slots.length,
          cyHat: desc.cyHat,
        };
        prevGoals = world.goalsScored;
        prevUnintendedBumps = unintendedBumps;
      }
    }
  }
  return stats;
}

const seeds = [101, 202, 303, 404, 505, 606];

function summarize(label, coachSec) {
  console.log(`\n=== ${label} (6 seeds; t=0..60s Normal T, t=60..90s switched to Heavy Stem) ===`);
  const agg = { 15: [], 30: [], 60: [], 90: [] };
  for (const seed of seeds) {
    const st = runDevelopmentalArc(seed, coachSec);
    for (const cp of [15, 30, 60, 90]) agg[cp].push(st[cp]);
  }
  const avg = (arr, k) => arr.reduce((a, b) => a + b[k], 0) / arr.length;
  for (const [cp, win] of [[15, '0–15s '], [30, '15–30s'], [60, '30–60s'], [90, '60–90s (Heavy Stem)']]) {
    const a = agg[cp];
    console.log(
      `  ${win.padEnd(20)}: ` +
      `Goals=${avg(a, 'goalsInWindow').toFixed(2)} (cum ${avg(a, 'totalGoals').toFixed(2)}) | ` +
      `Affs=${avg(a, 'affs').toFixed(1)} (LTM=${avg(a, 'ltm').toFixed(1)}) | ` +
      `MappedCells=${avg(a, 'solidCells').toFixed(1)} | ` +
      `RoutingBumps=${avg(a, 'routingBumps').toFixed(0)} | ` +
      `Slots=${avg(a, 'slots').toFixed(1)} | cyHat=${(avg(a, 'cyHat') * 100).toFixed(0)}cm`
    );
  }
}

summarize('1. PURE BLANK-SLATE SELF-DISCOVERY (Coach NEVER used)', 0);
summarize('2. COACHED BOOTSTRAP (Coach ON 0–15s, then COMPLETELY OFF 15–90s)', 15);
