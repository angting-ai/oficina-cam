import assert from 'node:assert/strict';
import {test} from 'node:test';
import {generate,gcode} from '../../../src/cam/engine.js';
import {motionPlan} from '../../../src/simulation/simulation.js';
import {adaptive15Cases} from '../../helpers/adaptive15-cases.mjs';
import {flatSweepAt} from '../../helpers/flat-sweep.mjs';
import {replay15} from '../../helpers/adaptive15-replay.mjs';

const fixtures=await adaptive15Cases();
const get=id=>fixtures.find(f=>f.id===id);
function run(f,baseline){
 const result=generate(f.model,f.p,undefined,f.options);
 const nc=gcode(result,f.options),plan=motionPlan(result,f.options.machine);
 const replay=replay15(f,result,nc,plan,baseline);
 return {result,nc,plan,replay};
}
const near=(a,b,epsilon=1e-7)=>assert.ok(Math.abs(a-b)<epsilon,a+' != '+b);

test('Replay #15 measures exported clearing and helical entry separately',()=>{
 const f=get('slot'),{result,nc,plan,replay:r}=run(f);
 assert.ok(r.spacingMM<.027&&r.binDeg<1&&r.pitchMM<.075);
 near(r.targetDeg,78.46304096718453);
 assert.ok(r.clearing.peakDeg<=r.targetDeg);
 assert.ok(r.clearing.p50Deg>0&&r.clearing.p50Deg<=r.clearing.p95Deg&&r.clearing.p95Deg<=r.clearing.p99Deg);
 assert.equal(r.clearing.aboveMM,0);
 assert.equal(r.entry.peakDeg,180);
 assert.ok(r.entry.aboveMM>0&&r.entry.aboveMM<r.entry.mm);
 near(r.entry.aboveSeconds,60*r.entry.aboveMM/f.p.plunge);
 assert.ok(r.entry.aboveSimulatedSeconds>r.entry.aboveSeconds);
 near(r.commands.reduce((s,c)=>s+c.seconds,3),plan.duration);
 near(r.commands.reduce((s,c)=>s+c.nominalSeconds,0),motionPlan(result).duration);
 const stops=r.commands.filter(c=>c.stop&&c.feed===1000).length;
 assert.ok(stops>0&&stops<r.commands.filter(c=>c.feed===1000).length);
 assert.equal(stops,plan.segments.filter(s=>s.feed===1000&&s.motionGeometry.exactStop).length);
 assert.ok(r.verticalChecks>0&&r.unverifiedVerticals===0);
 assert.ok(r.commands.some(c=>c.kind==='link'&&!c.area&&!c.angle));
 assert.equal(r.rapidRemovalMM2+r.plungeRemovalMM2+r.linkRemovalMM2+r.linkPeakDeg,0);
 assert.ok(r.radialMinMM>=.5&&r.axialMinMM===.5);
 assert.deepEqual(r.levels.map(l=>l.z),[-2.5,-4.5]);
 for(const l of r.levels){
  near(l.targetMM2,39*8-(4-Math.PI)*4,.02);
  near(l.coveredMM2+l.residualMM2,l.targetMM2);
  near(l.coveredMM2,r.commands.filter(c=>c.level===l.z).reduce((s,c)=>s+c.area,0));
  assert.equal(l.beyondMM2,0);
 }
 const continuous={...f,p:{...f.p,adaptive2dMotion:'continuous'}};
 const {replay:b}=run(continuous,r);
 assert.ok(b.commands.every(c=>!c.stop));
 for(const [i,l] of b.levels.entries()){
  assert.equal(l.digest,r.levels[i].digest);
  assert.equal(l.lostSamples+l.newBeyondSamples+l.gainedSamples,0);
 }
 const check=text=>replay15(f,result,text,plan);
 assert.throws(()=>check(nc.replace('X105.966','X105.967')),/NC\/simulation XYZ/);
 assert.throws(()=>check(nc.replace(/^G64$/m,'G61')),/NC\/simulation stop/);
 assert.throws(()=>check(nc.replace(/^G21 /m,'G20 ')));
});

test('Replay #15 retains the independent circle residual and verifies its coordinates',()=>{
 const f=get('circle'),{replay:r}=run(f);
 const {x:cx,y:cy,r:radius}=f.pockets[0].outer;
 for(const l of r.levels){
  assert.ok(l.beyondMM2>0);
  const {x,y,gapMM}=l.beyondWitness;
  assert.ok(Math.hypot(x-cx,y-cy)<=radius-f.p.allowance);
  assert.ok(gapMM>f.p.meshTolerance);
  let closest=Infinity;
  for(const c of r.commands){
   if(c.level!==l.z||c.z!==l.z||!['cut','link','helix'].includes(c.kind))continue;
   const b=[c.x,c.y,c.z],a=c.a[2]===l.z?c.a:b;
   closest=Math.min(closest,flatSweepAt({a,b},x,y,f.p.diameter/2+f.p.meshTolerance));
  }
  assert.equal(closest,Infinity,'the reported point must lie outside every expanded sweep');
 }
});

test('Replay #15 detects fresh material on a falsely labelled link and a local gap',()=>{
 const f=get('slot'),p={...f.p,adaptive2dMotion:'continuous'};
 const {result,replay:baseline}=run({...f,p});
 const {path,point,z}=baseline.commands.find(c=>c.kind==='cut');
 // Deliberately corrupt only this in-memory test path. Crossing unopened
 // stock cannot inherit a clearance claim from planner metadata.
 const bad=structuredClone(result);
 for(const row of bad.paths)for(const q of row)if(q[2]===z&&q[0]>119)q[0]=119+(q[0]-119)*.5;
 bad.paths[path][point]=[121,81,z];
 bad.adaptive2d.clearedLinks.push({path,point});
 const nc=gcode(bad,f.options),plan=motionPlan(bad,f.options.machine);
 const r=replay15({...f,p},bad,nc,plan,baseline);
 assert.ok(r.linkRemovalMM2>0&&r.linkPeakDeg>r.targetDeg);
 assert.equal(r.clearing.peakDeg,180);
 assert.ok(r.clearing.aboveMM>0&&r.clearing.aboveSimulatedSeconds>0);
 near(r.clearing.aboveSeconds,60*r.clearing.aboveMM/p.feed);
 assert.ok(r.levels[0].lostSamples>0&&r.levels[0].newBeyondSamples>0);
 assert.equal(r.levels[1].digest,baseline.levels[1].digest);
});
