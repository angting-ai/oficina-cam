import assert from 'node:assert/strict';
import {test} from 'node:test';
import {generate,validate,validatedHybridStops} from '../../../src/cam/engine.js';
import {detectCavity} from '../../../src/cam/3d/cavity.js';
import {motionPlan} from '../../../src/simulation/simulation.js';
import {adaptive15Cases} from '../../helpers/adaptive15-cases.mjs';

const cases=await adaptive15Cases();
const byId=Object.fromEntries(cases.map(f=>[f.id,f]));
test('Adaptive #15 starts each operation with the same cutter, stock settings and machine',()=>{
 assert.deepEqual(cases.map(f=>f.id),['rectangle','slot','islands','circle','single','irregular','mesh-slot']);
 for(const {id,p,model,options,pockets} of cases){
  validate(p,model);
  assert.equal(pockets.length,1);
  assert.deepEqual(model.size,id==='single'?[70,54,12]:id==='irregular'?[88,66,12]:[140,108,12]);
  assert.deepEqual([p.operation,p.adaptive2dStrategy,p.adaptive2dMotion,p.restMachining],
   ['adaptive2d','engagement','hybrid',false]);
  assert.deepEqual([p.tool,p.diameter,p.flutes,p.flute,p.reach,p.shankDiameter],['flat',4,4,18,24,4]);
  assert.deepEqual([p.feed,p.plunge,p.rpm,p.safe,p.step,p.depth,p.allowance],[1000,333.333,13000,5,1.6,2.5,.5]);
  assert.deepEqual([p.adaptive2dHelixDiameter,p.adaptive2dRampAngle,p.meshTolerance],[2,2,.1]);
  assert.deepEqual([p.marginX,p.marginY,p.top,p.bottomMargin],[0,0,0,0]);
  assert.deepEqual([p.originRef,p.originPoint,p.originZ,p.originAxis],['stock',0,'stock-top','x+']);
  assert.deepEqual([p.limitTopRef,p.limitTopOffset,p.limitBottomRef,p.limitBottomOffset],['stock-top',0,'stock-top',-5]);
  const {machine,postProcessor,fixtures}=options;
  assert.deepEqual([postProcessor,machine.rapidFeed,machine.acceleration,machine.junctionDeviation,fixtures],
   ['mach3',3000,150,.02,[]]);
 }
});

const onCircle=(loop,{x,y,r})=>loop.length>10&&loop.every(([u,v])=>Math.abs(Math.hypot(u-x,v-y)-r)<1e-6);
test('Adaptive #15 selects a single STEP floor and preserves each full-height island',()=>{
 const keys=new Set();
 for(const id of ['rectangle','slot','islands','circle','single']){
  const {p,model,options,pockets:[{outer,islands}]}=byId[id];
  const {floor,obstacleTriangles}=options.adaptiveCAD;
  assert.equal(p.areaMode,'cad-pocket');
  assert.deepEqual(floor,p.cadPocket);
  assert.equal(floor.planeZ,-5);
  assert.ok(obstacleTriangles.length>0);
  keys.add(floor.matchKey);
  const [boundary,...inner]=floor.loops;
  if(Array.isArray(outer))assert.deepEqual(new Set(boundary),new Set(outer.map(({x,y})=>[x,y])));
  else assert.ok(onCircle(boundary,outer));
  assert.equal(inner.length,id==='islands'?2:id==='single'?1:0);
  assert.equal(islands.length,inner.length);
  // The STEP loops prove the diameter at the floor. Check the opening in
  // the actual solid as well, so a short boss cannot stand in for an island.
  const [x,y]=floor.seed,opening=detectCavity(model,{x,y});
  assert.ok(Math.abs(opening.planeZ)<1e-6);
  assert.equal(opening.loops.length,1+islands.length);
  for(const island of islands){
   assert.ok(inner.some(loop=>onCircle(loop,island)));
   assert.ok(opening.loops.slice(1).some(loop=>onCircle(loop,island)));
  }
 }
 assert.equal(keys.size,5);
});

test('Adaptive #15 uses detected openings for both meshes, including the larger concave pocket',()=>{
 for(const id of ['irregular','mesh-slot']){
  const {p,options,pockets:[{outer}]}=byId[id];
  assert.equal(options.adaptiveCAD,undefined);
  assert.equal(p.areaMode,'cavity');
  assert.equal(p.areaCavities.length,1);
  const {loops,planeZ}=p.areaCavities[0];
  assert.ok(Math.abs(planeZ)<1e-6);
  assert.equal(loops.length,1);
  const loop=loops[0];
  for(const {x,y} of outer)assert.ok(loop.some(([u,v])=>Math.hypot(u-x,v-y)<1e-6));
  const area=Math.abs(loop.reduce((sum,[x,y],i)=>{
   const [u,v]=loop[(i+1)%loop.length];
   return sum+x*v-y*u;
  },0))/2;
  assert.ok(Math.abs(area-(id==='irregular'?72*26+40*24:40*9))<1e-6);
 }
});

test('Adaptive #15 validates the winning hybrid slot layout through STEP and mesh selections',()=>{
 const run=({model,p,options})=>generate(model,p,undefined,options);
 const cad=run(byId.slot),mesh=run(byId['mesh-slot']);
 assert.equal(cad.adaptive2d.geometrySource,'step');
 assert.equal(mesh.adaptive2d.geometrySource,'mesh-cavity');
 assert.deepEqual(cad.origin.position,[0,0,0]);
 assert.deepEqual(cad.adaptive2d.layers,[-2.5,-4.5]);
 assert.equal(cad.adaptive2d.entryOrbitDiameter,2);
 assert.equal(cad.pathEntryHeights[0],.5);
 assert.ok(Math.abs(cad.adaptive2d.engagementTargetDegrees-78.46304096718453)<1e-8);
 assert.equal(cad.adaptive2d.remainingBeyondTolerance,0);
 assert.equal(validatedHybridStops(cad),cad.pathExactStops);
 assert.deepEqual(mesh.paths,cad.paths);
 assert.deepEqual(mesh.pathExactStops,cad.pathExactStops);
 const plan=motionPlan(cad,byId.slot.options.machine);
 assert.equal(plan.segments[0].pauseSeconds,3);
 const cutting=plan.segments.filter(s=>s.feed===1000);
 assert.equal(cad.adaptive2d.layout,'slot-turns');
 assert.equal(cad.adaptive2d.layoutsCompared,2);
 assert.ok(plan.duration<225.927);
 assert.ok(new Set(cutting.map(s=>s.motionGeometry.commandId)).size<1574);
 const stops=new Set(cutting.filter(s=>s.motionGeometry.exactStop).map(s=>s.motionGeometry.commandId));
 assert.ok(stops.size>0&&stops.size<888);
});

test('Adaptive #15 keeps the original route with a fixture or explicit lead geometry',()=>{
 const {model,p,options}=byId.slot;
 const pin={id:'stop',type:'cylinder',name:'Stop',x:12,y:18,z:0,height:1,diameter:2,clearance:0};
 const baseline=generate(model,p,undefined,{...options,fixtures:[pin],machine:{...options.machine,holderDiameter:10,holderLength:15}});
 assert.equal(baseline.adaptive2d.layout,'long-straight');
 assert.equal(baseline.adaptive2d.layoutsCompared,1);
 const plan=motionPlan(baseline,options.machine);
 assert.equal(plan.segments.filter(s=>s.feed===1000&&s.motionGeometry.exactStop).length,888);
 assert.equal(plan.segments.filter(s=>s.feed===1000).length,1574);
 const manual=generate(model,{...p,leads:{enabled:true,in:{length:.05},match:true}},undefined,options);
 assert.equal(manual.adaptive2d.layout,'long-straight');
 assert.equal(manual.adaptive2d.layoutsCompared,1);
});
