import assert from 'node:assert/strict';
import {test} from 'node:test';
import {generate,gcode} from '../../../src/cam/engine.js';
import {motionPlan} from '../../../src/simulation/simulation.js';
import {roughingCases} from '../../helpers/roughing14-cases.mjs';
import {replayRoughing14} from '../../helpers/roughing14-replay.mjs';

// 8fb2aa3, reproducible with node scripts/benchmark-roughing14.mjs --baseline.
// Fingerprint the sampled floor AND the cells first touched at full depth.
// These include tiny pre-existing contour discrepancies between the levels.
// Reordering or shortening rapids must not hide any change to those samples.
const reference={
 step:['05817f85ef48bcea5618c975d47103e5b9f873b45be34e26197402b7ea448e92',
  'dc3f58b15ee26b3bbd9925427896bff4d31d1aa33f8d5c6beb7704534174dee1'],
 circular:['458a5f652144ac6511a9d55ab4541fc5f269a18a6edc4418bdddebb3e7c51625',
  '07b840bb8ff7690c4eee362e20bc2bd66f4107dfee60196c2b08e9ae33ecb2a1'],
 irregular:['06db4fa9eff53a9d6597c448b9f86ce4110380cabcb2ff88523f8cc4f6bfc4e8',
  'dc151f6fa0fd16a09962b82754775735d3c9b2a486818673114126e35ab6fbd9'],
 islands:['1f0275d88a2e6f1897f048ad33998b1f0fa21666c6e19c2be9a0632be1da430b',
  'a6c0cf757f908332b09cbc02995b7dfab808617b74e6eef7cd4c5fe687e20da3'],
 separated:['567aa50ca4a0474661bf73d004e06c649dd35bc92c0c3bcba473ef00863dd3bf',
  'bde920e1c37ac0bc5db568e557a0379305db7c636bc79b8ea5cc2fbc281c4cea']
};
const cases=await roughingCases();
assert.deepEqual(cases.map(f=>f.id),Object.keys(reference));
const run=f=>generate(f.model,f.p,()=>{},f.options);
for(const f of cases)test('Roughing #14 Mach3 replay: '+f.id,()=>{
 const r=run(f),s=replayRoughing14(f,r);
 assert.deepEqual([s.stockDigest,s.fringeDigest],reference[f.id]);
 assert.ok(s.coveragePct>98&&s.coveragePct<=100);
 assert.ok(s.residualBoundsMM3[0]<=s.residualMM3&&s.residualMM3<=s.residualBoundsMM3[1]);
 assert.equal(s.axialMinMM,.5);
 assert.ok(s.radialMinMM>=.5&&s.radialMinMM<=.6);
 assert.ok(s.entries>=2*f.pockets.length&&s.cuttingLinks>0);
 assert.equal(s.maxStepdownMM,2.5);
 assert.equal(s.linkFringeMM2,0);
 assert.equal(s.rapidRemovalMM3,0);
 assert.equal(s.returnBlocks,f.pockets.length);
 assert.equal(s.returnMaxBiteMM,0,'level return cuts new stock');
 if(f.id==='step'||f.id==='islands')assert.ok(s.rapidChecks>0&&s.arcs>0);
 assert.ok(s.simulationMaxErrorMM<1e-8);
});

// Deliberately unsafe synthetic paths sent through the real post and simulator.
// No planner certificates are consulted by the independent stock check.
const f=cases[0],source=run(f);
function probe(paths,z=5){
 return {...source,paths,links:undefined,pathDirectLinks:[],pathArcs:[],pathContinuations:[],
  pathEntryHeights:[5,z],pathRetractHeights:[5,z]};
}
test('Roughing #14 replay rejects an uncleared cutter edge even when the rapid center is clear',()=>{
 const patch=[[12,11,-2.5],[23,11,-2.5],[23,13,-2.5],[12,13,-2.5],
  [12,15,-2.5],[23,15,-2.5],[20,13,-2.5]];
 // At Y16 the center lies in the strip swept to Y17. Its edge reaches Y18.
 const transfer=y=>probe([patch,[[15,y,-2.5],[15,12,-2.5]]],-1);
 const good=replayRoughing14(f,transfer(13));
 assert.ok(good.rapidChecks>0&&good.rapidRemovalMM3===0);
 assert.throws(()=>replayRoughing14(f,transfer(16)),/rapid over uncleared material/);
});
test('Roughing #14 replay detects a circular island crossing, unprepared entry and skipped stock',()=>{
 const row=(x,z)=>probe([[[11,11,z],[x,11,z]]]);
 const across=probe([[[15,22.5,-2.5],[42,22.5,-2.5]]]);
 assert.throws(()=>replayRoughing14(f,across),/protected wall/);
 assert.throws(()=>replayRoughing14(f,row(20,-4.5)),/entry exceeds/);
 const previous=replayRoughing14(f,row(20,-2.5));
 assert.throws(()=>replayRoughing14(f,row(19,-2.5),previous),/leaves material/);
});
test('Roughing #14 replay detects one unit of NC rounding absent from simulation',()=>{
 const r=probe([[[11,11,-2.5],[20,11,-2.5]]]);
 const api={motionPlan,gcode:result=>gcode(result).replace('X20.000','X20.001')};
 assert.throws(()=>replayRoughing14(f,r,undefined,api),/XYZ mismatch/);
});
