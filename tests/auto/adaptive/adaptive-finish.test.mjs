// @ts-check
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readDXF,prepareDXFDrawing,dxfStockModel,dxfPaths} from '../../../src/importers/dxf.js';
import {generate,gcode,rotateModel,validatedHybridStops} from '../../../src/cam/engine.js';
import {adaptive15Cases} from '../../helpers/adaptive15-cases.mjs';
import {createProgram,programGcode,programGcodeLines} from '../../../src/postprocessors/program.js';
import {rotateOperationRegions} from '../../../src/projects/setup-update.js';
import {remapConfigurationRegions} from '../../../src/projects/configuration-cad-update.js';
import {adaptivePocketProject} from '../../helpers/adaptive-lead-model.mjs';
import {loadConfigurationState,parseProject,serializeProject} from '../../../src/projects/project.js';
import {leadGeometryKey} from '../../../src/cam/leads/options.js';
import {ncMotionRecords} from '../../helpers/nc-test-parser.mjs';
import {replayWallFinish} from '../../helpers/adaptive15-replay.mjs';
import {open39Case} from '../../helpers/open39-cases.mjs';
import {motionPlan} from '../../../src/simulation/simulation.js';

const cases=await adaptive15Cases();
const single=cases.find(f=>f.id==='single');
const slot=cases.find(f=>f.id==='slot');
const mesh=cases.find(f=>f.id==='mesh-slot');
function run(f,extra={}){
 return generate(f.model,{...f.p,adaptive2dFinish:true,...extra},undefined,f.options);
}

test('The radial reserve has no implicit value',()=>{
 assert.throws(()=>run(single),/reserva/i);
 for(const adaptive2dReserve of [0,-1,NaN,Infinity,3])assert.throws(()=>run(single,{adaptive2dReserve}),/reserva/i);
});

for(const allowance of [0,.5])test('A wall and its island at the original floor, allowance '+allowance,()=>{
 const r=run(single,{allowance,adaptive2dReserve:.2});
 assert.ok(r.adaptive2d.finish);
 assert.equal(r.adaptive2d.effectiveBottom,-5+allowance);
 assert.ok(validatedHybridStops(r));
 const plan=motionPlan(r,single.options.machine);
 const nc=gcode(r,single.options);
 const {rough,wall,targetDeg,layers,verticals}=replayWallFinish({...single,p:r.p},r,nc,plan);
 for(const surface of ['wall','island']){
  assert.ok(rough[surface]>=allowance+.2&&rough[surface]<=allowance+.3);
  assert.ok(wall[surface]>=allowance&&wall[surface]<=allowance+.1);
 }
 assert.ok(rough.peak<=targetDeg&&wall.peak>0&&wall.peak<=targetDeg);
 assert.ok(verticals>0&&layers.every(l=>l.beyondMM2===0&&l.coveragePct>99.9));
 assert.deepEqual(layers.map(l=>l.z),[-2.5,-5+allowance]);
 const {start,rows,prep}=r.adaptive2d.finish;
 assert.equal(rows-prep,2);
 assert.equal(Math.min(...r.paths.slice(0,start).flat().map(q=>q[2])),-5+allowance);
 assert.equal(r.paths.length,start+rows*2);
 for(const [i,row] of r.paths.slice(start).entries()){
  assert.ok(row.every(pt=>pt[2]===layers[Math.floor(i/rows)].z));
  if(i%rows>=prep)assert.deepEqual(row[0],row.at(-1));
 }
 for(const postProcessor of ['linuxcnc','grbl']){
  const other=gcode(r,{...single.options,postProcessor});
  assert.deepEqual(ncMotionRecords(other.split('\n')),ncMotionRecords(nc.split('\n')));
 }
});

test('A blind slot, manual helix, safe final depth and tampered path',()=>{
 const leads={enabled:true,entry:{mode:'required',x:98,y:81,id:leadGeometryKey(slot.p),kind:'point'}};
 const r=run(slot,{adaptive2dReserve:.2,leads});
 assert.deepEqual(r.adaptive2d.entryCenter,[98,81]);
 const nc=gcode(r,slot.options);
 const report=replayWallFinish({...slot,p:r.p},r,nc,motionPlan(r,slot.options.machine));
 assert.ok(report.wall.peak<=report.targetDeg&&report.layers.every(l=>!l.beyondMM2));
 for(const edit of [job=>job.paths.pop(),job=>job.p.adaptive2dReserve=.7,
  job=>job.pathContinuations[job.adaptive2d.finish.start]=true,job=>job.paths.at(-1)[1][2]-=.1]){
  const copy=structuredClone(r);
  edit(copy);
  assert.throws(()=>gcode(copy,slot.options),/acabamento/);
  assert.throws(()=>motionPlan(copy,slot.options.machine),/acabamento/);
 }
});

test('A combined program can raise the common safe height but cannot lower the verified retract',()=>{
 const next=generate(slot.model,{...slot.p,safe:8},undefined,slot.options);
 for(const leads of [undefined,{enabled:true,entry:{mode:'required',x:98,y:81,id:leadGeometryKey(slot.p),kind:'point'}}]){
  const result=run(slot,{adaptive2dReserve:.2,leads});
  const program=createProgram([{result,toolNumber:1},{result:next,toolNumber:1}]);
  assert.equal(program.operations[0].result.p.safe,8);
  assert.match(programGcode(program,slot.options),/G0 Z8\.000/);
  assert.ok(motionPlan(program,slot.options.machine).duration>0);
  const broken=createProgram([{result:next,toolNumber:1},{result:structuredClone(result),toolNumber:1}]);
  broken.operations.at(-1).result.paths.pop();
  assert.throws(()=>programGcodeLines(broken,slot.options).next(),/acabamento/);
  result.p.safe-=.05;
  assert.throws(()=>gcode(result,slot.options),/acabamento/);
 }
});

test('Open ends stay open, every descent is in air and each pocket is completed before the next',()=>{
 for(const id of ['one','both','multi']){
  const f=open39Case(id);
  const r=run(f,{adaptive2dReserve:.2});
  for(const edit of [job=>job.p.marginX=5,job=>job.p.top=2,job=>job.modelSize[0]++,
   job=>job.p.areaFaces.pop(),job=>job.p.originX=1,job=>job.p.originZValue=2]){
   const changed=structuredClone(r);
   edit(changed);
   assert.throws(()=>gcode(changed,f.options),/acabamento/);
   assert.throws(()=>motionPlan(changed,f.options.machine),/acabamento/);
  }
  const info=r.adaptive2d.finish;
  assert.equal(r.adaptive2d.entryMode,'stock-edge');
  assert.equal(r.adaptive2d.remainingBeyondTolerance,0);
  const all=info.regions??[info];
  assert.equal(all.length,f.regions.length);
  for(const [i,{start,rows,levels,prep}] of all.entries()){
   const {y0,y1}=f.regions[i];
   for(const [k,z] of levels.entries()){
    const walls=r.paths.slice(start+k*rows+prep,start+(k+1)*rows);
    assert.equal(walls.length,id==='one'?1:2);
    for(const row of walls){
     assert.ok(row.every(([x,y,h])=>y>=y0+2.2&&y<=y1-2.2&&h===z));
     for(const [x] of [row[0],row.at(-1)])assert.ok(x<-2||x>32);
     if(id==='one')assert.ok(row.every(([x])=>x<=27.8));
     else assert.equal(row[0][1],row.at(-1)[1]);
    }
   }
   assert.equal(start+rows*levels.length,all[i+1]?all[i+1].start-levels.length:r.paths.length);
  }
  assert.ok(validatedHybridStops(r));
  assert.match(gcode(r,f.options),/M30/);
 }
 const open=open39Case('one');
 const preferred={enabled:true,entry:{mode:'preferred',x:1,y:6,id:leadGeometryKey(open.p),kind:'point'}};
 const fallback=run(open,{adaptive2dReserve:.2,leads:preferred});
 assert.equal(fallback.adaptive2d.entryMode,'stock-edge');
 assert.equal(fallback.leadMarkers[0].matched,false);
 assert.throws(()=>run(open,{adaptive2dReserve:.2,leads:{enabled:true,entry:{mode:'helix'}}}),/acabamento/);
 for(const id of ['clamp','missing'])assert.throws(()=>run(open39Case(id),{adaptive2dReserve:.2}),/acabamento/i);
});

test('Reserve must fit without a fallback and the assembly must reach the floor',()=>{
 assert.throws(()=>run(slot,{adaptive2dReserve:1}),/reserva impede/);
 assert.throws(()=>run(slot,{adaptive2dReserve:.5}),/carga|folga/);
 for(const override of [{flute:4,reach:10},{flute:3,reach:4},{adaptive2dMotion:'continuous'},{rotaryAngle:0},{tool:'ball'}])
  assert.throws(()=>run(slot,{adaptive2dReserve:.2,...override}),/alcance|comprimento|acabamento|reta/i);
 const {p,model,options}=slot;
 const [w,d,h]=model.size;
 const part={id:'i1',name:'i1',sourceId:'step',start:0,count:model.triangles.length,min:[0,0,-h],max:[w,d,0],step:true};
 const cadPocket={...p.cadPocket,matchKey:'i1:'+p.cadPocket.matchKey};
 const floor={...options.adaptiveCAD.floor,matchKey:cadPocket.matchKey};
 assert.throws(()=>run({model:{...model,assemblyParts:[part]},p:{...p,assemblyIds:['i1'],cadPocket},
  options:{...options,adaptiveCAD:{...options.adaptiveCAD,floor}}},{adaptive2dReserve:.2}),/acabamento/);
 const fixtures=[{id:'a',name:'Clamp',type:'cylinder',x:132,y:81,z:0,height:27,diameter:2,clearance:.5}];
 const withClamp=machine=>run({...slot,options:{...options,machine,fixtures}},{adaptive2dReserve:.2});
 assert.throws(()=>withClamp(options.machine),/porta-ferramenta|haste/);
 const machine={...options.machine,holderDiameter:12,holderLength:32};
 assert.equal(withClamp(machine).fixtureReport.complete,true);
 fixtures[0].x=98;
 assert.throws(()=>withClamp(machine),/fixador|fixação|clamp/i);
});

test('A closed vector pocket follows its programmed floor, not the radial reserve',()=>{
 const raw=[0,'SECTION',2,'ENTITIES',0,'CIRCLE',10,10,20,10,40,10,0,'ENDSEC',0,'EOF',''].join('\n');
 const model=dxfStockModel(prepareDXFDrawing(readDXF(raw),{unit:'mm',thickness:12,name:'circle.dxf'}));
 const p={...mesh.p,areaMode:'dxf-profile',dxfProfileIds:dxfPaths(model.dxf).map(q=>q.id),contourDepthMode:'fixed',contourDepth:5};
 delete p.areaCavities;
 const r=run({model,p,options:mesh.options},{adaptive2dReserve:.2});
 assert.equal(r.adaptive2d.effectiveBottom,-5);
 assert.equal(r.adaptive2d.finish.allowance,.5);
 assert.equal(r.adaptive2d.remainingBeyondTolerance,0);
});

test('Wall finishing is opt-in and versioned only in setups that need it',()=>{
 const save=(parameters,draft=parameters)=>serializeProject({name:'Finish',originalModel:mesh.model,setup:{},tools:[],
  draft:{parameters:draft,toolNumber:1,pending:true},operations:[{id:1,name:'Slot',toolNumber:1,parameters}]});
 const old=save(mesh.p);
 const prev=parseProject(old).operations[0].parameters;
 assert.equal(prev.adaptive2dFinish,undefined);
 const plain=gcode(generate(mesh.model,prev,undefined,mesh.options),mesh.options);
 const off=run(mesh,{...prev,adaptive2dFinish:false,adaptive2dReserve:.9});
 assert.equal(gcode(off,mesh.options),plain);
 assert.equal(save({...mesh.p,adaptive2dFinish:false}),old);
 const draft={...mesh.p,adaptive2dFinish:true};
 const raw=save({...draft,adaptive2dReserve:.2},draft);
 const restored=parseProject(raw);
 assert.equal(restored.draft.parameters.adaptive2dReserve,undefined);
 assert.equal(restored.draft.parameters.adaptive2dFinish,true);
 const on=restored.operations[0].parameters;
 assert.equal(on.adaptive2dReserve,.2);
 assert.equal(on.adaptive2dFinish,true);
 const r=generate(mesh.model,on,undefined,mesh.options);
 assert.equal(r.adaptive2d.effectiveBottom,-4.5);
 assert.notEqual(gcode(r,mesh.options),plain);
 const configurations=[parseProject(old),restored].map((state,i)=>({
  id:'47c6eb47-3696-4bab-9b2b-3d0113430db'+i,name:'Setup '+i,state
 }));
 const file=serializeProject({...configurations[0].state,activeConfigurationId:configurations[0].id,configurations});
 const reopened=parseProject(serializeProject(parseProject(file,{lazyConfigurations:true})));
 const config=loadConfigurationState(reopened.configurations[1].state);
 assert.equal(config.operations[0].parameters.adaptive2dReserve,.2);
 const broken=JSON.parse(raw);
 assert.equal(broken.version,51);
 delete broken.operations[0].parameters.adaptive2dReserve;
 assert.throws(()=>parseProject(JSON.stringify(broken)),/reserva/);
});

test('Reorienting a pocket or updating its STEP retains the reserve without retaining stale permission',async()=>{
 const p={...mesh.p,adaptive2dFinish:true,adaptive2dReserve:.2};
 const part=rotateModel(mesh.model,[0,0,90]);
 const rotated=rotateOperationRegions(mesh.model,part,p);
 assert.equal(rotated.needsAreaReview,false);
 assert.equal(rotated.parameters.adaptive2dReserve,.2);
 assert.equal(generate(part,rotated.parameters,undefined,mesh.options).adaptive2d.finish.allowance,.5);
 assert.equal(rotateOperationRegions(mesh.model,rotateModel(mesh.model,[90,0,0]),p).needsAreaReview,true);
 const doc=parseProject(await adaptivePocketProject(true));
 const {source,originalModel:model}=doc;
 const next=structuredClone(model);
 const remap=remapConfigurationRegions(model,model,source,next,next,source);
 const params={...doc.operations[0].parameters,adaptive2dFinish:true,adaptive2dReserve:.2};
 params.leads={enabled:true,entry:{mode:'required',x:51,y:27,id:leadGeometryKey(params),kind:'point'}};
 const updated=remap(params);
 assert.equal(updated.keptCount,1);
 assert.equal(updated.parameters.adaptive2dReserve,.2);
 assert.equal(updated.parameters.leads.entry.id,'review');
 assert.equal(updated.needsAreaReview,true);
});
