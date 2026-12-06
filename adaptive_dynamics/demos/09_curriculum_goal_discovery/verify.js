#!/usr/bin/env node
'use strict';

const Sim = require('./sim.js');

const SEEDS = [101, 202, 303, 404, 505, 606, 707, 808];

function runThreeWayTrial(seed, variant, examRegimeIdx) {
  const isCurr = variant === 'curriculum';
  const isOracle = variant === 'oracle';

  const world = Sim.createWorld(seed, {
    regimeIdx: 0,
    curriculumEnabled: isCurr,
    startChapter: isCurr ? 1 : 4,
  });
  world.stayInCh4 = true; // Keep Ch.1 -> Ch.4 training on Normal T before the standardized Final Exam!

  const agent = Sim.createAgent({
    seed: seed + 1000,
    oracleGoal: isOracle,
    enableFocus: true,
    enableSkills: true,
  });

  const trainSteps = 180 * 60;
  const examSteps = 120 * 60;

  let goalDiscoveredAt = isOracle ? 0 : null;
  let ch2At = null, ch3At = null, ch4At = null;
  let trainRewards = 0, trainFullGoals = 0;

  for (let s = 0; s < trainSteps; s++) {
    const obs = Sim.stepEpisode(world, agent);
    if (obs.scored) {
      trainRewards++;
      if (obs.scoredIoU >= 0.76 && world.iouThresh >= 0.76) trainFullGoals++;
    }
    if (goalDiscoveredAt === null && agent.goalModel.inferredLandmark === 'green' && agent.goalModel.confidence >= 0.65) {
      goalDiscoveredAt = world.time;
    }
    if (isCurr) {
      if (ch2At === null && world.chapter >= 2) ch2At = world.time;
      if (ch3At === null && world.chapter >= 3) ch3At = world.time;
      if (ch4At === null && world.chapter >= 4) ch4At = world.time;
    }
  }

  // ---- IDENTICAL STANDARDIZED FINAL EXAM (180s -> 300s, 120s Full Push-T, same seed RNG!) ----
  world.examMode = true;
  world.curriculumEnabled = false;
  world.iouThresh = Sim.GOAL_IOU_THRESH;
  world.holdTime = 0.22;
  // Reset world's RNG identically across A, B, C so all three get the EXACT SAME Exam target sequence!
  world.rng = (function (sd) {
    let a = (sd ^ 0x9e3779b9) >>> 0;
    return function () {
      a |= 0; a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  })(seed + 7777);
  Sim.setRegime(world, examRegimeIdx);
  Sim.spawnFullRandomGoal(world, true);
  agent.activeSkill = null; agent.curSyllable = null; agent.eligTrace = [];

  let examGoals = 0;
  const examDurs = [];
  for (let s = 0; s < examSteps; s++) {
    const obs = Sim.stepEpisode(world, agent);
    if (obs.scored) {
      examGoals++;
      examDurs.push(obs.solveDuration);
    }
  }

  let basics = 0, chained = 0, compiled = 0;
  for (let i = 0; i < agent.skills.length; i++) {
    const sk = agent.skills[i];
    if (sk.tier === 'compiled') compiled++;
    else if (sk.tier === 'chained') chained++;
    else if (sk.tier === 'basic') basics++;
  }

  return {
    goalDiscoveredAt,
    goalConf: agent.goalModel.confidence,
    inferred: agent.goalModel.inferredLandmark,
    learnedAngW: agent.goalModel.learnedAngW,
    finalChapter: world.chapter,
    ch2At, ch3At, ch4At,
    trainRewards, trainFullGoals,
    examGoals, examDurs,
    skillsLen: agent.skills.length,
    peakSkills: agent.peakSkills,
    pruned: agent.skillsPruned,
    basics, chained, compiled,
    cumCompiled: agent.skillsCompiled,
    ltm: agent.ltmCount,
  };
}

function avg(arr) { return arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : 0; }

function runSuite(title, examRegimeIdx) {
  console.log('\n============================================================================');
  console.log(title);
  console.log('============================================================================');
  const variants = [
    ['curriculum',   'A. Demo 09 Curriculum (Sparse Reward ONLY) '],
    ['unstructured', 'B. Unstructured       (Sparse Reward ONLY) '],
    ['oracle',       'C. Demo 08 Reference  (Oracle Goal Formula)'],
  ];
  for (const [key, label] of variants) {
    const res = SEEDS.map(sd => runThreeWayTrial(sd, key, examRegimeIdx));
    const disc = res.filter(r => r.goalDiscoveredAt !== null);
    const discStr = disc.length + '/' + res.length + (disc.length ? ' (avg ' + avg(disc.map(r => r.goalDiscoveredAt)).toFixed(1) + 's)' : '');
    const examAvg = avg(res.map(r => r.examGoals)).toFixed(2);
    const allDurs = res.flatMap(r => r.examDurs);
    const durStr = allDurs.length ? avg(allDurs).toFixed(1) + 's' : 'n/a';
    const bankStr = avg(res.map(r => r.skillsLen)).toFixed(1) + ' (peak ' + avg(res.map(r => r.peakSkills)).toFixed(1) + ', pruned ' + avg(res.map(r => r.pruned)).toFixed(1) + ')';
    const tierStr = 'Bas=' + avg(res.map(r => r.basics)).toFixed(1) + ' Ch=' + avg(res.map(r => r.chained)).toFixed(1) + ' Cmp=' + avg(res.map(r => r.compiled)).toFixed(1) + ' (cum ' + avg(res.map(r => r.cumCompiled)).toFixed(1) + ')';
    console.log(`${label} | ExamGoals=${examAvg} | AvgSolve=${durStr} | GoalDisc=${discStr}`);
    console.log(`   TrainRew=${avg(res.map(r => r.trainRewards)).toFixed(1)} | AngW=${avg(res.map(r => r.learnedAngW)).toFixed(2)} | LTM=${avg(res.map(r => r.ltm)).toFixed(1)} | ElasticBank=${bankStr} | ${tierStr}`);
    if (key === 'curriculum') {
      const c4 = res.filter(r => r.ch4At !== null);
      console.log(`   Curriculum Pace: Ch2=${avg(res.filter(r=>r.ch2At).map(r=>r.ch2At)).toFixed(1)}s -> Ch3=${avg(res.filter(r=>r.ch3At).map(r=>r.ch3At)).toFixed(1)}s -> Ch4=${c4.length}/${res.length} (avg ${c4.length?avg(c4.map(r=>r.ch4At)).toFixed(1)+'s':'n/a'})`);
    }
  }
}

runSuite('Suite 1: 3-Way Training (0-180s) -> IDENTICAL Full Push-T Final Exam (180-300s, Normal T)', 0);
runSuite('Suite 2: 3-Way Training (0-180s Normal T) -> IDENTICAL Heavy Stem Final Exam (180-300s)', 2);
