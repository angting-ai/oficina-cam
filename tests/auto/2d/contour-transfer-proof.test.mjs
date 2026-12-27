import test from 'node:test';
import assert from 'node:assert/strict';
import {contourTransferHeights} from '../../../src/cam/2d/contour-transfer-proof.js';
import {fitMach3Arcs} from '../../../src/cam/arc-motion.js';
import {createFixtureObstacles} from '../../../src/safety/fixture-obstacles.js';
import {resolveOrigin,toWork} from '../../../src/cam/engine.js';

const model={size:[32,24,12]},base={operation:'contours2d',tool:'flat',diameter:4,flute:18,reach:24,
 shankDiameter:4,holderDiameter:10,holderLength:15,top:0,safe:5,meshTolerance:.1,allowance:.5};
const level=(points,z=-2.5)=>points.map(([x,y])=>[x,y,z]);
function plan(paths,params={}){
 const p={...base,...params};
 return {paths,p,origin:resolveOrigin(model.size,p),pathEntryHeights:paths.map(()=>p.safe),
  pathRetractHeights:paths.map(()=>p.safe)};
}
function rectangle(params={}){
 const row=[];
 for(let y=5;y<=15;y++)row.push(...(y%2?[[5,y],[21,y]]:[[21,y],[5,y]]));
 row.push([9,9]);
 return plan([level(row),level([[15,9],[16,9]],-4.5)],params);
}
const prove=(r,obstacles)=>contourTransferHeights(model,r,obstacles);

test('the whole G0 can stay below the top above a swept level, with independent NC rounding',()=>{
 const result=rectangle({originAxis:'y-',originRef:'custom',originX:.1234,originY:-.2345,originZ:'custom',originZValue:.4567});
 const before=structuredClone(result),trial=prove(result);
 assert.deepEqual(result,before);
 assert.notEqual(trial.entries,result.pathEntryHeights);
 assert.notEqual(trial.retracts,result.pathRetractHeights);
 assert.equal(trial.entries[0],base.safe);
 assert.equal(trial.retracts[0],base.safe);
 const cutZ=Number(toWork(result.paths[0][0],result.origin)[2].toFixed(3));
 for(const z of [trial.entries[1],trial.retracts[1]]){
  const work=z-result.origin.position[2];
  assert.ok(Math.abs(work-Number(work.toFixed(3)))<1e-9);
  assert.ok(work>=cutZ+base.meshTolerance&&work<0);
 }
 assert.ok(prove(rectangle({meshTolerance:.2})).entries[1]>prove(rectangle()).entries[1]);
});

test('a valid cutting link fills a gap, a stale link or future cut supplies no evidence',()=>{
 const row=level([[6,7.8],[18,7.8],[18,12.2],[6,12.2],[6,10]]);
 const bridge=level([[18,10],[18,9]]),target=level([[12,10],[12,9]],-4.5);
 const r=plan([row,bridge,target]);
 r.pathDirectLinks=[null,{kind:'planar-contour',from:row.at(-1).slice(),to:bridge[0],diameter:4,allowance:.5},null];
 const proposal=prove(r);
 assert.equal(proposal.entries[1],base.safe);
 assert.equal(proposal.retracts[1],base.safe);
 assert.ok(proposal.entries[2]<0);
 r.pathDirectLinks[1].from[0]+=.001;
 assert.equal(prove(r),null);
 assert.equal(prove(plan([row,target,bridge],{top:1,meshTolerance:.08})),null);
});

test('a clear diagonal does not certify the corners of the dog-leg',()=>{
 const diagonals=[[5,6.5],[19,20.5],[19,19],[5,5],[5,3.5],[19,17.5],[19,19],[8,8]];
 const trial=prove(plan([level(diagonals),level([[16,16],[16,15]],-4.5)]));
 assert.ok(trial.entries[1]<0);
 assert.ok(trial.retracts[1]>base.top);
});

test('a fitted G2 leaves a sliver inside the original chord sweep',()=>{
 const curve=Array.from({length:10},(_,i)=>{
  const angle=(i-4.5)*.125;
  return [15+10*Math.sin(angle),2+10*Math.cos(angle)];
 });
 const r=plan([level([[10,13.4],[20,13.4]]),level(curve),level([[15,11.996],[15,13]],-4.5)]);
 assert.ok(prove(r).entries[2]<0);
 const arcs=fitMach3Arcs(r.paths[1],r.origin,.1,()=>true);
 assert.equal(arcs.length,1);
 // At X15 the cutter's lower edge on the G2 stays above the target rim.
 const [arc]=arcs;
 assert.ok(arc.center[1]+arc.radius>r.paths[2][0][1]);
 r.pathArcs=[[],arcs,[]];
 assert.equal(prove(r),null);
});

test('an uncovered cutter rim, a prepared-stock assumption or an out-of-bounds column cannot certify a rapid',()=>{
 const r=plan([level([[5,10],[20,10]]),level([[12,10.1],[15,10.1]],-4.5)]);
 r.limits={assumesClearedAbove:true,stockTop:-2.5};
 assert.equal(prove(r),null);
 const outside=rectangle();
 outside.paths[1][0][0]=1.99;
 assert.equal(prove(outside),null);
});

test('reject an unproved shoulder or holder even with a fully cleared cutter footprint',()=>{
 const short={flute:3.5,reach:3.8,shankDiameter:4,holderDiameter:5};
 assert.ok(prove(rectangle(short)).entries[1]<0);
 for(const change of [{shankDiameter:18},{holderDiameter:18},{shankDiameter:undefined},{holderDiameter:undefined}])
  assert.equal(prove(rectangle({...short,...change})),null);
});

test('fixture checks include the cutter edge on the lowered rapid',()=>{
 const r=rectangle();
 const obstacle=y=>createFixtureObstacles([{id:'pin',name:'Pin',type:'cylinder',diameter:.2,
  x:12,y,z:-2,height:.5,clearance:0}],r.p);
 assert.ok(prove(r,obstacle(11.5)));
 assert.equal(prove(r,obstacle(10.95)),null);
});

test('leave continuations, manual leads and other strategies alone',()=>{
 const r=rectangle();
 r.paths.splice(1,0,[[9,9,-2.5],[9,9,-4.5]]);
 r.pathEntryHeights.push(base.safe);r.pathRetractHeights.push(base.safe);
 r.pathContinuations=[false,true,false];
 const trial=prove(r);
 assert.equal(trial.entries[1],base.safe);
 assert.equal(trial.retracts[1],base.safe);
 assert.ok(trial.entries[2]<0);
 for(const change of [{operation:'adaptive2d'},{tool:'ball'},{leads:{enabled:true,entry:{mode:'required'}}}])
  assert.equal(prove(rectangle(change)),null);
});
