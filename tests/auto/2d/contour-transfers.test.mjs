import test from 'node:test';
import assert from 'node:assert/strict';
import {generate,gcode} from '../../../src/cam/engine.js';
import {applyLocalLinks} from '../../../src/cam/local-links.js';
import {simulationTimingSummary} from '../../../src/simulation/simulation.js';
import {roughingCases} from '../../helpers/roughing14-cases.mjs';
import {ncMotionRecords} from '../../helpers/nc-test-parser.mjs';

const cases=await roughingCases();
const fixture=id=>cases.find(f=>f.id===id);
const run=(f,p={},options={})=>generate(f.model,{...f.p,...p},()=>{},{...f.options,...options});
const step=fixture('step'),reference=run(step);
function moves(result,postProcessor='mach3'){
 const lines=gcode(result,{postProcessor}).split(/\r?\n/);
 if(postProcessor==='estlcam')lines.unshift('G91.1');
 return ncMotionRecords(lines).moves;
}

test('STEP level return reaches the original plunge at cutting feed on all four posts',()=>{
 const {paths,contours,p}=reference;
 const {levelReturns}=contours.optimization;
 assert.equal(levelReturns.length,1);
 const [{i,span,z}]=levelReturns;
 assert.equal(i,contours.layers[0].paths);
 assert.equal(z,-2.5);
 const [x,y]=paths[i][0],end=paths[i-1].at(-1);
 assert.deepEqual(end,[x,y,z]);
 assert.ok(Math.abs(span-Math.hypot(25.95-25.4,39.331-41))<1e-9);
 for(const post of ['mach3','grbl','linuxcnc','estlcam']){
  const nc=moves(reference,post),plunge=nc.findIndex(m=>m[3]===-4.5);
  // The modal decoder discards repeated positions. No actual G0 movement
  // may intervene between the residual pass, return, plunge and first cut.
  assert.deepEqual(nc.slice(plunge-2,plunge+1),[
   ['G1',25.4,41,z,p.feed],['G1',25.95,39.331,z,p.feed],['G1',25.95,39.331,-4.5,p.plunge]
  ],post);
  const [mode,,,depth,feed]=nc[plunge+1];
  assert.deepEqual([mode,depth,feed],['G1',-4.5,p.feed],post);
  // Both horizontal dog-legs can intersect the island. Only the arrival
  // column on level two may descend in rapid into the first-level pocket.
  const approach=nc.filter(([mode,x,y])=>mode==='G0'&&x===30.6&&y===41);
  assert.equal(approach.length,3);
  assert.ok(approach.slice(0,2).every(m=>m[3]>p.top));
  assert.ok(approach[2][3]>z&&approach[2][3]<p.top);
 }
});

test('a pin on the island catches the cutter edge in the G0 rectangle and restores full retracts',()=>{
 const pin={id:'pin',name:'Pin',type:'cylinder',x:28,y:30,z:0,height:2,diameter:2,clearance:0};
 const machine={...step.options.machine,holderDiameter:10,holderLength:15};
 const clamped=run(step,{},{fixtures:[pin],machine});
 const gap=30.6-pin.x-pin.diameter/2;
 assert.ok(gap>0&&gap<step.p.diameter/2);
 assert.equal(clamped.fixtureReport.status,'clear');
 assert.equal(clamped.fixtureAvoidance.omittedLength,0);
 assert.ok(!clamped.contours.optimization.levelReturns?.length);
 const crossing=moves(clamped).filter(([mode,x,y])=>mode==='G0'&&x===30.6&&y===41);
 assert.equal(crossing.length,2);
 assert.ok(crossing.every(m=>m[3]===step.p.safe));

 // No offset intersects the pin. The unclipped rows are an independent
 // copy of the original cuts, before the sole added feed segment.
 const rows=reference.paths.slice(),[{i}]=reference.contours.optimization.levelReturns;
 rows[i-1]=rows[i-1].slice(0,-1);
 assert.deepEqual(rows,clamped.paths);
 assert.deepEqual(reference.pathArcs,clamped.pathArcs);
 const baseline=applyLocalLinks(step.model,{...reference,paths:rows});
 const seconds=r=>simulationTimingSummary(r,step.options.machine).duration;
 const saved=seconds(baseline)-seconds(reference);
 assert.ok(saved>0);
 assert.ok(Math.abs(saved-reference.contours.optimization.transferSecondsSaved)<1e-8);
});

test('a size pass without a stock reserve never adds a feed return across levels',()=>{
 for(const allowance of [0,.01]){
  const r=run(step,{allowance});
  assert.ok(!r.contours.optimization.levelReturns?.length);
  assert.ok(r.pathRetractHeights[r.contours.layers[0].paths]>r.contours.zs[0]);
 }
});

test('a long return is rejected when cutting feed makes the full cycle slower',()=>{
 const circle=fixture('circular'),fast=run(circle),slow=run(circle,{feed:150,plunge:150});
 const [{i}]=fast.contours.optimization.levelReturns;
 assert.ok(!slow.contours.optimization.levelReturns?.length);
 assert.ok(slow.pathRetractHeights[i]>slow.p.top);
 assert.deepEqual(fast.paths[i-1].slice(0,-1),slow.paths[i-1]);
 assert.deepEqual(fast.paths[i],slow.paths[i]);
});

test('required entry and exit picks retain their own positions on both levels',()=>{
 const pick=y=>({kind:'point',mode:'required',x:35,y});
 const result=run(step,{leads:{enabled:true,entry:pick(17),exit:pick(14)}});
 assert.ok(!result.contours.optimization.levelReturns?.length);
 assert.deepEqual(result.leadMarkers.filter(m=>m.requested&&m.matched).map(m=>m.actual),
  [[35,17,-2.5],[35,14,-2.5],[35,17,-4.5],[35,14,-4.5]]);
 const nc=moves(result),exit=nc.findIndex(m=>m[0]==='G1'&&m[1]===35&&m[2]===14&&m[3]===-2.5);
 assert.ok(exit>=0&&nc[exit+1][0]==='G0'&&nc[exit+1][3]>-2.5);
});

test('returns stay within a cavity and only one above-stock rapid changes pockets',()=>{
 const result=run(fixture('separated')),{sequence,optimization}=result.contours;
 assert.deepEqual(sequence.map(s=>[s.index,s.z]),[[1,-2.5],[1,-4.5],[2,-2.5],[2,-4.5]]);
 assert.deepEqual(optimization.levelReturns.map(s=>s.i),[sequence[1].firstPath,sequence[3].firstPath]);
 const nc=moves(result),crossings=nc.filter((m,i)=>i&&Math.abs(m[1]-nc[i-1][1])>150);
 assert.equal(crossings.length,1);
 assert.ok(crossings[0][0]==='G0'&&crossings[0][3]>result.p.top);
});

test('altering removal history, the holder or a proven height invalidates the transfer before output',()=>{
 for(const change of [
  r=>r.paths[0][1][0]+=.1,r=>r.p.holderDiameter=40,r=>r.pathEntryHeights[21]-=.5,
  r=>r.pathRetractHeights[11]-=.1,r=>r.paths[10].pop()
 ]){
  const changed=structuredClone(reference);
  change(changed);
  assert.throws(()=>gcode(changed,{postProcessor:'mach3'}),/Recalcule/);
  assert.throws(()=>simulationTimingSummary(changed,step.options.machine),/Recalcule/);
 }
});
