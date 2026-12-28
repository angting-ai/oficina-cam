// @ts-check
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {generate,gcode,validatedHybridStops} from '../../../src/cam/engine.js';
import {motionPlan} from '../../../src/simulation/simulation.js';
import {adaptive15Cases} from '../../helpers/adaptive15-cases.mjs';
import {replay15} from '../../helpers/adaptive15-replay.mjs';
import {createHybridLinks} from '../../../src/cam/adaptive/adaptive-hybrid-links.js';
import {ncMotionRecords} from '../../helpers/nc-test-parser.mjs';

const cases=await adaptive15Cases();
function measure(id,p={},machine={},fixtures=[]){
 const f=cases.find(item=>item.id===id);
 const params={...f.p,...p};
 const setup={...f.options,fixtures,machine:{...f.options.machine,...machine}};
 const result=generate(f.model,params,undefined,setup);
 const plan=motionPlan(result,setup.machine);
 const up=plan.segments.filter(s=>s.kind==='rapid'&&s.b[2]>s.a[2]);
 return {f,result,plan,up,nc:gcode(result,setup)};
}

test('Long planar links replace only the faster empty transfers, including on the short last layer',()=>{
 const job=measure('single');
 const {f,result,plan,nc,up}=job;
 assert.equal(up.length,6);
 assert.ok(validatedHybridStops(result));
 const replay=replay15(f,result,nc,plan);
 const direct=replay.commands.filter(c=>c.kind==='link'&&c.mm>16);
 assert.equal(direct.length,4);
 assert.ok(direct.every(c=>c.declaredLink&&c.stop&&replay.commands[replay.commands.indexOf(c)-1].stop));
 assert.ok(direct.every(c=>c.area===0&&c.angle===0));
 assert.equal(replay.rapidRemovalMM2+replay.plungeRemovalMM2+replay.linkRemovalMM2+replay.unverifiedVerticals,0);
 assert.ok(replay.clearing.peakDeg<=replay.targetDeg&&replay.radialMinMM>=.5&&replay.axialMinMM===.5);
 assert.ok(replay.levels.every(l=>!l.beyondMM2&&l.digest==='d27f724c0c2336faaf20705dc99ad3ac633317a3cac228392f376338be9d9964'));
 const original=measure('single',{},{holderDiameter:18,holderLength:25});
 assert.equal(original.up.length,10);
 assert.ok(plan.duration<original.plan.duration);
 assert.equal(result.adaptive2d.verifiedLength,original.result.adaptive2d.verifiedLength);
 assert.deepEqual(result.pathRampEnds,original.result.pathRampEnds);
 const reference=ncMotionRecords(nc.split('\n'));
 for(const postProcessor of ['grbl','linuxcnc']){
  const other=gcode(result,{...f.options,postProcessor});
  assert.deepEqual(ncMotionRecords(other.split('\n')),reference);
 }
 // A transfer can only prepend a single point to an unchanged cutting row.
 for(const [i,row] of result.paths.entries()){
  const prior=original.result.paths[i];
  if(row.length===prior.length){
   assert.deepEqual(row,prior);
   assert.deepEqual(result.pathSegmentFeeds[i],original.result.pathSegmentFeeds[i]);
  }
  else{
   assert.deepEqual(row.slice(1),prior);
   assert.deepEqual(result.pathSegmentFeeds[i].slice(1),original.result.pathSegmentFeeds[i]);
   assert.deepEqual(row[0],result.paths[i-1].at(-1));
   assert.equal(result.pathContinuations[i],true);
  }
 }
});

test('Exact motion labels the long transfer and does not remove stock',()=>{
 const {f,result,plan,nc}=measure('rectangle',{safe:14,adaptive2dMotion:'exact'});
 const replay=replay15({...f,p:{...f.p,safe:14}},result,nc,plan);
 assert.equal(result.adaptive2d.clearedLinks.length,2);
 assert.ok(replay.commands.filter(c=>c.declaredLink).every(c=>c.stop&&!c.area&&!c.angle));
 assert.equal(replay.rapidRemovalMM2+replay.plungeRemovalMM2+replay.linkRemovalMM2+replay.unverifiedVerticals,0);
 assert.ok(replay.clearing.peakDeg<=replay.targetDeg);
});

test('Assembly and indexed setups preserve their original approach and withdrawal',()=>{
 const {model,p,options}=cases.find(f=>f.id==='single');
 const [w,d,h]=model.size;
 const part={id:'i1',name:'i1',sourceId:'step',start:0,count:model.triangles.length,min:[0,0,-h],max:[w,d,0],step:true};
 const cadPocket={...p.cadPocket,matchKey:'i1:'+p.cadPocket.matchKey};
 const floor={...options.adaptiveCAD.floor,matchKey:cadPocket.matchKey};
 const assembly=generate({...model,assemblyParts:[part]},{...p,assemblyIds:['i1'],cadPocket},undefined,
  {...options,adaptiveCAD:{...options.adaptiveCAD,floor}});
 const indexed=generate(model,{...p,rotaryAngle:0,originZ:'custom',originZValue:-6},undefined,options);
 const noMachine=generate(model,p,undefined,{adaptiveCAD:options.adaptiveCAD});
 for(const job of [assembly,indexed,noMachine]){
  const plan=motionPlan(job,options.machine);
  assert.equal(plan.segments.filter(s=>s.kind==='rapid'&&s.b[2]>s.a[2]).length,10);
  assert.ok(Math.abs(plan.duration-597.273058)<.001);
 }
});

test('Twenty millimetre transfer rejects an uncleared rim, a blocked wall and a slow alternative',()=>{
 const pt=(x,y)=>[x,y,-2];
 function offers(offset,safeModel,seconds=.1){
  const longLinks=new Set();
  const origin={position:[0,0,0],axes:[[1,0,0],[0,1,0],[0,0,1]]};
  const linkTiming={motion:()=>.5,cut:()=>seconds,lowerBound:()=>0};
  const connect=createHybridLinks({bounds:{min:[0,0],max:[40,40]},radius:2,z:-2,
   p:{safe:5,plunge:200},origin,snap:v=>v,safeModel,linkTiming,retractHeight:()=>5,
   linkSegments:new WeakSet(),stats:{},longLinks});
  // The axis is entirely clear for both offsets. A one-millimetre shift
  // leaves a strip of uncut material under the upper half of the disk.
  connect([pt(5,10),pt(5,10-offset),pt(25,10-offset),pt(25,10)],-.5,0);
  const next=[pt(5,10),pt(5,14)];
  assert.equal(connect(next,-.5,0),next);
  return longLinks.has(next);
 }
 assert.equal(offers(0,()=>true),true);
 assert.equal(offers(1,()=>true),false);
 assert.equal(offers(0,([a,b])=>Math.min(a[0],b[0])>15||Math.max(a[0],b[0])<15),false);
 assert.equal(offers(0,()=>true,3),false);
});

test('Island crossing and unprofitable long links keep the original retracts',()=>{
 const blocked=measure('islands');
 assert.equal(blocked.up.length,4);
 const transfer=blocked.plan.segments.find(s=>s.kind==='rapid'&&s.a[0]===39.132&&s.b[0]===49.196);
 assert.deepEqual(transfer.a,[39.132,26.038,5]);
 assert.deepEqual(transfer.b,[49.196,29.824,5]);
 // The last disk cannot pass through the island at (46,23), radius 5.
 const mid=transfer.a.map((v,i)=>(v+transfer.b[i])/2);
 assert.ok(Math.hypot(mid[0]-46,mid[1]-23)<5+blocked.f.p.diameter/2);
 const clamp={id:'a',name:'Clamp',type:'cylinder',x:2,y:2,z:0,height:5,diameter:2,clearance:.5};
 const clamped=measure('single',{},{},[clamp]);
 assert.equal(clamped.up.length,10);
 const slow=measure('single',{feed:200});
 assert.equal(slow.up.length,measure('single',{feed:200},{holderDiameter:14,holderLength:20}).up.length);
});
