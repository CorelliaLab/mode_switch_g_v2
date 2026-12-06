#!/usr/bin/env node
'use strict';

const Sim = require('./sim.js');
const Sim09 = require('../09_curriculum_goal_discovery/sim.js');

const SEEDS = [101, 202, 303, 404, 505, 606, 707, 808];

function runParityCheck() {
  const w9 = Sim09.createWorld(101, { regimeIdx: 0, curriculumEnabled: true, startChapter: 1 });
  const a9 = Sim09.createAgent({ seed: 1101, oracleGoal: false, enableFocus: true, enableSkills: true });
  const w10 = Sim.createWorld(101, { regimeIdx: 0, curriculumEnabled: true, startChapter: 1 });
  const a10 = Sim.createAgent({ seed: 1101, oracleGoal: false, enableFocus: true, enableSkills: true, enableFrustration: false });

  for (let s = 0; s < 60 * 60; s++) {
    Sim09.stepEpisode(w9, a9);
    Sim.stepEpisode(w10, a10);
  }
  const diff = Math.abs(w9.tx - w10.tx) + Math.abs(w9.ty - w10.ty) + Math.abs(w9.theta - w10.theta) + Math.abs(w9.goalsScored - w10.goalsScored);
  console.log('Parity check (Demo 10 enableFrustration=false vs Demo 09 over 60s): diff =', diff.toExponential(2), '| goals:', w9.goalsScored, 'vs', w10.goalsScored);
  if (diff > 1e-9) {
    console.error('WARNING: enableFrustration=false diverged from Demo 09!');
    process.exitCode = 1;
  }
}

function runCurriculumCh5Trial(seed, enableFrustration) {
  const world = Sim.createWorld(seed, { regimeIdx: 0, curriculumEnabled: true, startChapter: 1 });
  const agent = Sim.createAgent({ seed: seed + 1000, oracleGoal: false, enableFocus: true, enableSkills: true, enableFrustration });

  const totalSteps = 400 * 60;
  let fullGoals = 0, ch5Goals = 0, stalls45 = 0, maxStall = 0;
  let goalStart = 0;

  for (let s = 0; s < totalSteps; s++) {
    const prevCh = world.chapter;
    const prevFull = world.iouThresh >= 0.76;
    const obs = Sim.stepEpisode(world, agent);
    if (obs.scored) {
      if (prevFull) {
        fullGoals++;
        if (prevCh === 5) ch5Goals++;
        const dur = world.time - goalStart;
        if (dur > maxStall) maxStall = dur;
        if (dur > 45) stalls45++;
      }
      goalStart = world.time;
    }
  }
  // Check ongoing stall at end of episode!
  if (world.iouThresh >= 0.76) {
    const tailDur = world.time - goalStart;
    if (tailDur > maxStall) maxStall = tailDur;
    if (tailDur > 45) stalls45++;
  }

  return {
    fullGoals, ch5Goals, stalls45, maxStall,
    chapter: world.chapter,
    jolts: agent.joltEscapes,
    fRecons: agent.frustRecons,
    recons: agent.reconsolidations,
    skills: agent.skills.length,
    compiled: agent.skillsCompiled,
  };
}

function runPhysicsStressTrial(seed, enableFrustration) {
  const world = Sim.createWorld(seed, { regimeIdx: 0, curriculumEnabled: false });
  const agent = Sim.createAgent({ seed: seed + 1000, oracleGoal: true, enableFocus: true, enableSkills: true, enableFrustration });

  // Switch physics every 90s: Normal T (0-90) -> Heavy Stem (90-180) -> Heavy Bar (180-270) -> Casters+Ice (270-360)
  const schedule = [0, 2, 1, 3];
  const totalSteps = 360 * 60;
  const phaseGoals = [0, 0, 0, 0];
  let stalls45 = 0, maxStall = 0, goalStart = 0;

  for (let s = 0; s < totalSteps; s++) {
    const pIdx = Math.min(3, Math.floor(s / (90 * 60)));
    if (s % (90 * 60) === 0 && s > 0) {
      Sim.setRegime(world, schedule[pIdx]);
    }
    const obs = Sim.stepEpisode(world, agent);
    if (obs.scored) {
      phaseGoals[pIdx]++;
      const dur = world.time - goalStart;
      if (dur > maxStall) maxStall = dur;
      if (dur > 45) stalls45++;
      goalStart = world.time;
    }
  }
  const tailDur = world.time - goalStart;
  if (tailDur > maxStall) maxStall = tailDur;
  if (tailDur > 45) stalls45++;

  return {
    total: phaseGoals.reduce((a, b) => a + b, 0),
    phaseGoals,
    stalls45, maxStall,
    jolts: agent.joltEscapes,
    fRecons: agent.frustRecons,
    recons: agent.reconsolidations,
  };
}

function avg(arr) { return arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : 0; }

runParityCheck();

console.log('\n================================================================================');
console.log('Suite 1: Long-Horizon 400s Curriculum Ch.1 -> Ch.5 Rotating Physics (Sparse Reward, 8 seeds)');
console.log('================================================================================');
for (const en of [false, true]) {
  const res = SEEDS.map(sd => runCurriculumCh5Trial(sd, en));
  const label = en ? 'Demo 10 (Frustration ON )' : 'Demo 09 (Frustration OFF)';
  const worst = Math.max(...res.map(r => r.maxStall)).toFixed(1);
  console.log(
    `${label} | FullGoals=${avg(res.map(r => r.fullGoals)).toFixed(2)} | Ch5Goals=${avg(res.map(r => r.ch5Goals)).toFixed(2)} | Stalls>45s=${avg(res.map(r => r.stalls45)).toFixed(2)} | AvgMaxStall=${avg(res.map(r => r.maxStall)).toFixed(1)}s (Worst ${worst}s)`
  );
  if (en) {
    console.log(
      `   JoltEscapes=${avg(res.map(r => r.jolts)).toFixed(1)} | FrustRecons=${avg(res.map(r => r.fRecons)).toFixed(1)} | CumCompiled=${avg(res.map(r => r.compiled)).toFixed(1)}`
    );
  }
}

console.log('\n================================================================================');
console.log('Suite 2: 360s Physics-Switch Stress Test (Normal -> HeavyStem -> HeavyBar -> Ice, 8 seeds)');
console.log('================================================================================');
for (const en of [false, true]) {
  const res = SEEDS.map(sd => runPhysicsStressTrial(sd, en));
  const label = en ? 'Demo 10 (Frustration ON )' : 'Demo 09 (Frustration OFF)';
  const p = [0, 1, 2, 3].map(i => avg(res.map(r => r.phaseGoals[i])).toFixed(2));
  const worst = Math.max(...res.map(r => r.maxStall)).toFixed(1);
  console.log(
    `${label} | Total=${avg(res.map(r => r.total)).toFixed(2)} [N=${p[0]} HS=${p[1]} HB=${p[2]} Ice=${p[3]}] | Stalls>45s=${avg(res.map(r => r.stalls45)).toFixed(2)} | AvgMaxStall=${avg(res.map(r => r.maxStall)).toFixed(1)}s (Worst ${worst}s)`
  );
  if (en) {
    console.log(
      `   JoltEscapes=${avg(res.map(r => r.jolts)).toFixed(1)} | FrustRecons=${avg(res.map(r => r.fRecons)).toFixed(1)}`
    );
  }
}
