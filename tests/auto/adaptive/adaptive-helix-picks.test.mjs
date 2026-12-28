import test from 'node:test';
import assert from 'node:assert/strict';
import {remapConfigurationRegions} from '../../../src/projects/configuration-cad-update.js';
import {adaptivePocketProject} from '../../helpers/adaptive-lead-model.mjs';
import {open39Case} from '../../helpers/open39-cases.mjs';
import {readDXF,prepareDXFDrawing,dxfStockModel,dxfPaths} from '../../../src/importers/dxf.js';
import {adaptive15Cases} from '../../helpers/adaptive15-cases.mjs';
import {generate,gcode} from '../../../src/cam/engine.js';
import {leadGeometryKey,leadErrors} from '../../../src/cam/leads/options.js';
import {parseProject,serializeProject} from '../../../src/projects/project.js';
import {motionPlan} from '../../../src/simulation/simulation.js';
import {replay15} from '../../helpers/adaptive15-replay.mjs';

const cases=await adaptive15Cases();
const slot=cases.find(item=>item.id==='slot');
const mesh=cases.find(item=>item.id==='mesh-slot');
const islands=cases.find(item=>item.id==='islands');
function selected(f,mode,x,y){
 const entry=mode==='helix'?{mode}:{mode,x,y,id:leadGeometryKey(f.p),kind:'point'};
 return {...f.p,leads:{enabled:true,entry}};
}
const run=(f,p,options=f.options)=>generate(f.model,p,undefined,options);
test('Adaptive helix · selected center on every rounded descending layer including short bottom, simulation and three posts',()=>{
 for(const f of [slot,mesh]){
  const p=selected(f,'required',98,81);
  const r=run(f,p);
  assert.deepEqual(r.adaptive2d.entryCenter,[98,81]);
  assert.deepEqual(r.origin,run(f,f.p).origin);
  const rows=r.paths.filter((_,i)=>r.pathRampEnds[i]);
  assert.equal(rows.length,2);
  assert.deepEqual(rows.map(row=>row.at(-1)[2]),[-2.5,-4.5]);
  assert.ok(rows.every(row=>row.every(([x,y])=>Math.abs(Math.hypot(x-98,y-81)-1)<.001)));
  for(const postProcessor of ['mach3','grbl','linuxcnc']){
   const nc=gcode(r,{...f.options,postProcessor});
   assert.match(nc,/X99(?:\.0*)?\s*Y81\b/);
  }
  const replay=replay15(f,r,gcode(r,f.options),motionPlan(r,f.options.machine));
  assert.equal(replay.clearing.aboveMM+replay.linkRemovalMM2+replay.rapidRemovalMM2+replay.unverifiedVerticals,0);
  assert.ok(replay.levels.every(l=>!l.beyondMM2));
  const raw=serializeProject({name:'Center',originalModel:mesh.model,setup:{},tools:[],
   draft:{parameters:selected(mesh,'required',98,81),toolNumber:1,pending:true},
   operations:[{id:1,name:'Slot',toolNumber:1,parameters:selected(mesh,'required',98,81)}]});
  const restored=parseProject(raw).operations[0].parameters;
  assert.deepEqual(restored.leads.entry,selected(mesh,'required',98,81).leads.entry);
  assert.deepEqual(run(mesh,restored).adaptive2d.entryCenter,[98,81]);
 }
});
test('Adaptive helix · blocked orbit, island, mandatory auto center, stale pick and automatic alternative',()=>{
 for(const [f,x,y] of [[slot,105,77],[islands,24,30]]){
  assert.throws(()=>run(f,selected(f,'required',x,y)),/hélice/i);
  const r=run(f,selected(f,'preferred',x,y));
  const m=r.leadMarkers.find(m=>m.role==='entry');
  assert.equal(m.matched,false);
  assert.deepEqual(m.requested,[x,y]);
  assert.deepEqual(m.actual.slice(0,2),r.adaptive2d.entryCenter);
  assert.ok(r.pathRampEnds[0]>0);
 }
 const automatic=run(slot,selected(slot,'helix'));
 assert.ok(automatic.pathRampEnds[0]>0);
 assert.throws(()=>run(slot,{...selected(slot,'helix'),adaptive2dHelixDiameter:3.2,allowance:1}),/hélice/i);
 const p=selected(slot,'required',98,81);
 p.leads.entry.id='review';
 assert.throws(()=>run(slot,p),{message:leadErrors.stale});
});
test('Adaptive helix · per-pocket binding is geometric, reversed pick order, no duplicate requirements',()=>{
 const raw=[0,'SECTION',2,'ENTITIES',...[10,510].flatMap(x=>[0,'CIRCLE',10,x,20,10,40,10]),0,'ENDSEC',0,'EOF',''].join('\n');
 const model=dxfStockModel(prepareDXFDrawing(readDXF(raw),{unit:'mm',thickness:12,name:'twin.dxf'}));
 const plain={...mesh.p};
 delete plain.areaCavities;
 const f={model,p:{...plain,areaMode:'dxf-profile',dxfProfileIds:dxfPaths(model.dxf).map(q=>q.id),
  contourDepthMode:'fixed',contourDepth:2}};
 const p=selected(f,'required',510,10);
 p.leads.entry.additional=[{x:10,y:10,kind:'point',id:p.leads.entry.id}];
 const r=run(f,p);
 assert.deepEqual(r.leadMarkers.filter(m=>m.role==='entry').map(m=>m.actual[0]).sort((a,b)=>a-b),[10,510]);
 p.leads.entry.additional[0].x=509;
 assert.throws(()=>run(f,p),/único centro/);
 p.leads.entry.additional[0].x=210;
 assert.throws(()=>run(f,p),/único centro/);
});
test('Adaptive helix · entry at a verified open edge stays automatic unless a helix is required',()=>{
 const f=open39Case('one','2d-pure');
 assert.equal(run(f,f.p).adaptive2d.entryMode,'stock-edge');
 const alt=run(f,selected(f,'preferred',1,6));
 assert.equal(alt.adaptive2d.entryMode,'stock-edge');
 assert.equal(alt.leadMarkers[0].matched,false);
 assert.deepEqual(alt.leadMarkers[0].actual,alt.paths[0][0]);
 assert.throws(()=>run(f,selected(f,'required',1,6)),/hélice/);
 const r=run(f,selected(f,'helix'));
 assert.notEqual(r.adaptive2d.entryMode,'stock-edge');
 assert.ok(r.pathRampEnds[0]>0);
});
test('Adaptive helix · fractional layers, shaped approaches and an unchanged STEP floor after model replacement',async()=>{
 const p={...selected(slot,'required',98,81),depth:.1,limitBottomOffset:-.8};
 p.leads.in={length:.1,vertical:.05};
 const result=run(slot,p);
 assert.equal(result.adaptive2d.layers.length,8);
 assert.equal(result.adaptive2d.layers.at(-1),-.8);
 const file=parseProject(await adaptivePocketProject());
 const {source,originalModel:model}=file;
 const next=structuredClone(model);
 const f={p:file.operations[0].parameters};
 const remap=remapConfigurationRegions(model,model,source,next,next,source);
 const updated=remap(selected(f,'required',12,10));
 assert.equal(updated.keptCount,1);
 assert.equal(updated.needsAreaReview,true);
 assert.equal(updated.parameters.leads.entry.id,'review');
});
test('Adaptive helix · reversal, exit override, fixture, wide shank, assembly and indexed job stay blocked',()=>{
 const p=selected(slot,'required',98,81);
 const fixtures=[{id:'a',name:'Clamp',type:'cylinder',x:99,y:81,z:0,height:6,diameter:2,clearance:.5}];
 assert.throws(()=>run(slot,p,{...slot.options,fixtures}),/fixador|fixação|clamp/i);
 const away=[{...fixtures[0],x:132,height:27}];
 assert.throws(()=>run(slot,p,{...slot.options,fixtures:away}),/porta-ferramenta|haste/);
 const machine={...slot.options.machine,holderDiameter:12,holderLength:32};
 const clear=run(slot,p,{...slot.options,fixtures:away,machine});
 assert.equal(clear.fixtureReport.complete,true);
 assert.throws(()=>run(slot,{...p,shankDiameter:6}),/haste/);
 assert.throws(()=>run(slot,{...p,reach:4,flute:3}),/alcance/i);
 for(const other of [{rotaryAngle:0},{assemblyIds:['a']},{leads:{...p.leads,reverse:true}},
  {leads:{...p.leads,exit:p.leads.entry}}])assert.throws(()=>run(slot,{...p,...other}));
});
