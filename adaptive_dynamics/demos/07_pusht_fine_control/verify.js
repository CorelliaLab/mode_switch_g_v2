'use strict';

const Sim = require('./sim.js');

function runScenario(seed, enableFocus, coachSec, secondRegimeIdx) {
  const world = Sim.createWorld(seed, 0);
  const agent = Sim.createAgent({
    seed: seed * 17 + 3,
    coachActive: coachSec > 0,
    enableFocus,
  });

  const totalSteps = Math.round(90 / Sim.DT);
  let soloGoalsPhase1 = 0; // 15..60s (Normal T, solo)
  let soloGoalsPhase2 = 0; // 60..90s (secondRegime, solo)
  let coachGoals = 0;

  // Track 50% -> 78% finishing efficiency (solo only, t >= coachSec)
  let reached50Count = 0;
  let convertedCount = 0;
  let finishTimeSum = 0;
  let in50Zone = false;
  let entered50At = 0;
  let lastGoalKey = '';
  let soloOvershootsStart = 0;
  let soloOvershootsRecorded = false;
  let precisionNormal = 0;

  for (let s = 1; s <= totalSteps; s++) {
    const t = s * Sim.DT;
    if (coachSec > 0 && agent.coachActive && t >= coachSec) {
      agent.coachActive = false;
      agent.behaviorMode = 'skill';
    }
    if (!soloOvershootsRecorded && t >= coachSec) {
      soloOvershootsStart = agent.overshootCount;
      soloOvershootsRecorded = true;
    }
    if (Math.abs(t - 60.0) < Sim.DT * 0.5) {
      precisionNormal = agent.slots[agent.activeSlotIdx].precisionBias;
      if (secondRegimeIdx != null && secondRegimeIdx !== 0) {
        Sim.setRegime(world, secondRegimeIdx);
      }
    }

    const obs = Sim.stepEpisode(world, agent, Sim.DT);

    if (obs.scored) {
      if (t < coachSec) coachGoals++;
      else if (t < 60.0) soloGoalsPhase1++;
      else soloGoalsPhase2++;

      if (t >= coachSec && in50Zone) {
        convertedCount++;
        finishTimeSum += (t - entered50At);
        in50Zone = false;
      }
    }

    if (t >= coachSec) {
      const gk = world.gx.toFixed(2) + ',' + world.gy.toFixed(2);
      if (gk !== lastGoalKey) {
        lastGoalKey = gk;
        in50Zone = false;
      }
      if (!in50Zone && world.iou >= 0.50) {
        in50Zone = true;
        entered50At = t;
        reached50Count++;
      }
    }
  }

  const precisionFinal = agent.slots[agent.activeSlotIdx].precisionBias;
  return {
    coachGoals,
    soloGoalsPhase1,
    soloGoalsPhase2,
    soloTotal: soloGoalsPhase1 + soloGoalsPhase2,
    totalGoals: world.goalsScored,
    overshoots: agent.overshootCount - soloOvershootsStart,
    reached50Count,
    convertedCount,
    avgFinishSec: convertedCount > 0 ? finishTimeSum / convertedCount : null,
    precisionNormal,
    precisionFinal,
    ltm: agent.ltmCount,
  };
}

const seeds = [101, 202, 303, 404, 505, 606, 707, 808];

function compareSuite(title, coachSec, secondRegimeIdx) {
  console.log(`\n=== ${title} (8 seeds) ===`);
  for (const [label, enableFocus] of [
    ['Demo 06 Baseline (No Focus) ', false],
    ['Demo 07 Fine Control (Focus)', true],
  ]) {
    const res = seeds.map((sd) => runScenario(sd, enableFocus, coachSec, secondRegimeIdx));
    const avg = (k) => res.reduce((a, b) => a + b[k], 0) / res.length;
    const totR50 = res.reduce((a, b) => a + b.reached50Count, 0);
    const totConv = res.reduce((a, b) => a + b.convertedCount, 0);
    const finTimes = res.filter((r) => r.avgFinishSec != null).map((r) => r.avgFinishSec);
    const avgFin = finTimes.length ? (finTimes.reduce((a, b) => a + b, 0) / finTimes.length).toFixed(2) + 's' : 'n/a';
    const convPct = totR50 > 0 ? Math.round((totConv / totR50) * 100) : 0;

    console.log(
      `  ${label}: SoloP1(15-60s)=${avg('soloGoalsPhase1').toFixed(2)} | SoloP2(60-90s)=${avg('soloGoalsPhase2').toFixed(2)} | ` +
      `SoloTotal=${avg('soloTotal').toFixed(2)} | Overshoots=${avg('overshoots').toFixed(1)} | ` +
      `50%->78% Conv=${convPct}% (${totConv}/${totR50}, avg ${avgFin}) | ` +
      `PrecBias=${Math.round(avg('precisionNormal') * 100)}%->${Math.round(avg('precisionFinal') * 100)}%`
    );
  }
}

compareSuite('1. COACHED (0-15s) -> SOLO NORMAL T (15-60s) -> HEAVY STEM (60-90s)', 15, 2);
compareSuite('2. COACHED (0-15s) -> SOLO NORMAL T (15-60s) -> CASTERS + ICE (60-90s)', 15, 3);
compareSuite('3. PURE BLANK-SLATE SOLO (Coach NEVER used, 0-90s Normal T)', 0, 0);
