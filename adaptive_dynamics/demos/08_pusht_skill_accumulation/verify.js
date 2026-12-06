#!/usr/bin/env node
'use strict';

const Sim = require('./sim.js');
const Sim07 = require('../07_pusht_fine_control/sim.js');

const SEEDS = [101, 202, 303, 404, 505, 606, 707, 808];

function runParityCheck() {
  const w7 = Sim07.createWorld(101, 0);
  const a7 = Sim07.createAgent({ seed: 1101, coachActive: true, enableFocus: true });
  const w8 = Sim.createWorld(101, 0);
  const a8 = Sim.createAgent({ seed: 1101, coachActive: true, enableFocus: true, enableSkills: false });

  for (let s = 0; s < 60 * 45; s++) {
    if (s === 60 * 15) { a7.coachActive = false; a8.coachActive = false; }
    Sim07.stepEpisode(w7, a7);
    Sim.stepEpisode(w8, a8);
  }
  const diff = Math.abs(w7.tx - w8.tx) + Math.abs(w7.ty - w8.ty) + Math.abs(w7.theta - w8.theta) + Math.abs(w7.goalsScored - w8.goalsScored);
  console.log('Parity check (Demo 08 enableSkills=false vs Demo 07 over 45s): diff =', diff.toExponential(2), '| goals:', w7.goalsScored, 'vs', w8.goalsScored);
  if (diff > 1e-9) {
    console.error('WARNING: enableSkills=false diverged from Demo 07!');
    process.exitCode = 1;
  }
}

function runTrial(seed, cfg) {
  const world = Sim.createWorld(seed, cfg.startRegime || 0);
  const agent = Sim.createAgent({
    seed: seed + 1000,
    coachActive: cfg.coachSec > 0,
    enableFocus: true,
    enableSkills: cfg.enableSkills,
  });

  const totalSec = cfg.totalSec;
  const totalSteps = Math.round(totalSec * 60);
  const coachSteps = Math.round(cfg.coachSec * 60);
  const switchSteps = cfg.switchSec != null ? Math.round(cfg.switchSec * 60) : -1;

  const w1End = cfg.windows[0], w2End = cfg.windows[1], w3End = cfg.windows[2];
  let gCoach = 0, gW1 = 0, gW2 = 0, gW3 = 0;
  const solveDursEarly = [], solveDursLate = [];

  for (let s = 0; s < totalSteps; s++) {
    if (s === coachSteps && cfg.coachSec > 0) agent.coachActive = false;
    if (s === switchSteps && cfg.switchRegime != null) Sim.setRegime(world, cfg.switchRegime);

    const obs = Sim.stepEpisode(world, agent);
    if (obs.scored) {
      const t = world.time;
      if (t <= cfg.coachSec) gCoach++;
      else if (t <= w1End) { gW1++; solveDursEarly.push(obs.solveDuration); }
      else if (t <= w2End) { gW2++; }
      else if (t <= w3End) { gW3++; solveDursLate.push(obs.solveDuration); }
    }
  }

  let basics = 0, chained = 0, compiled = 0, fragments = 0, multiRegimeSkills = 0;
  for (let i = 0; i < agent.skills.length; i++) {
    const sk = agent.skills[i];
    if (sk.tier === 'compiled') compiled++;
    else if (sk.tier === 'chained') chained++;
    else if (sk.tier === 'basic') basics++;
    else fragments++;
    if (Object.keys(sk.regimeConf).length >= 2) multiRegimeSkills++;
  }

  return {
    gCoach, gW1, gW2, gW3,
    gSolo: gW1 + gW2 + gW3,
    solveDursEarly, solveDursLate,
    skillsLen: agent.skills.length,
    fragments, basics, chained, compiled,
    skillsCreated: agent.skillsCreated,
    skillsChained: agent.skillsChained,
    skillsCompiled: agent.skillsCompiled,
    skillsEvicted: agent.skillsEvicted,
    invocations: agent.skillInvocations,
    completions: agent.skillCompletions,
    aborts: agent.skillAborts,
    assistedSolves: agent.skillAssistedSolves,
    multiRegimeSkills,
    slots: agent.slots.length,
    ltm: agent.ltmCount,
  };
}

function avg(arr) { return arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : 0; }

function runSuite(title, cfgBase) {
  console.log('\n====================================================================');
  console.log(title);
  console.log('====================================================================');
  for (const enableSkills of [false, true]) {
    const label = enableSkills ? 'Demo 08 (Skills ON )' : 'Demo 07 (Skills OFF)';
    const res = SEEDS.map(sd => runTrial(sd, Object.assign({}, cfgBase, { enableSkills })));
    const allEarly = res.flatMap(r => r.solveDursEarly);
    const allLate = res.flatMap(r => r.solveDursLate);
    const w1 = avg(res.map(r => r.gW1)).toFixed(2);
    const w2 = avg(res.map(r => r.gW2)).toFixed(2);
    const w3 = avg(res.map(r => r.gW3)).toFixed(2);
    const tot = avg(res.map(r => r.gSolo)).toFixed(2);
    const dE = allEarly.length ? avg(allEarly).toFixed(1) + 's' : 'n/a';
    const dL = allLate.length ? avg(allLate).toFixed(1) + 's' : 'n/a';

    console.log(
      `${label} | W1=${w1}  W2=${w2}  W3=${w3}  | SoloTotal=${tot} | AvgSolve(W1->W3): ${dE} -> ${dL}`
    );
    if (enableSkills) {
      const bank = avg(res.map(r => r.skillsLen)).toFixed(1);
      const bas = avg(res.map(r => r.basics)).toFixed(1);
      const ch = avg(res.map(r => r.chained)).toFixed(1);
      const cmp = avg(res.map(r => r.compiled)).toFixed(1);
      const cumCmp = avg(res.map(r => r.skillsCompiled)).toFixed(1);
      const ev = avg(res.map(r => r.skillsEvicted)).toFixed(1);
      const inv = avg(res.map(r => r.invocations)).toFixed(1);
      const ok = avg(res.map(r => r.completions)).toFixed(1);
      const ab = avg(res.map(r => r.aborts)).toFixed(1);
      const as = avg(res.map(r => r.assistedSolves)).toFixed(1);
      const mr = avg(res.map(r => r.multiRegimeSkills)).toFixed(1);
      console.log(
        `   Skill Bank: ${bank}/14 regs (Basic=${bas}, Chained=${ch}, Compiled=${cmp}, CumCompiled=${cumCmp}, Evicted=${ev})`
      );
      console.log(
        `   Execution:  Invoked=${inv}, Completed=${ok}, Aborted=${ab}, SkillAssistedSolves=${as}, MultiRegime=${mr}`
      );
    }
  }
}

runParityCheck();

runSuite(
  'Suite 1: Long-Horizon Mastery Curve (Coach 0-15s -> Solo Normal T 15-240s; W1=15-90s, W2=90-165s, W3=165-240s)',
  { startRegime: 0, coachSec: 15, totalSec: 240, windows: [90, 165, 240] }
);

runSuite(
  'Suite 2: Pure Blank-Slate Solo (Coach NEVER used; 0-240s Normal T; W1=0-80s, W2=80-160s, W3=160-240s)',
  { startRegime: 0, coachSec: 0, totalSec: 240, windows: [80, 160, 240] }
);

runSuite(
  'Suite 3: Global Skill Transfer & Regime Switch (Coach 0-15s -> Normal T 15-150s -> Heavy Stem 150-240s; W1=15-82s, W2=82-150s, W3=150-240s HeavyStem)',
  { startRegime: 0, coachSec: 15, switchSec: 150, switchRegime: 2, totalSec: 240, windows: [82.5, 150, 240] }
);
