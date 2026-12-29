import {test} from 'node:test';
import assert from 'node:assert/strict';
import {generate,gcode} from '../../../src/cam/engine.js';
import {demoFaces} from '../../../src/cam/2d/area.js';
import {createProgram,prepareMachiningContext,withPreviousPlanarHeight} from '../../../src/postprocessors/program.js';
import {parseProject,serializeProject} from '../../../src/projects/project.js';
import {stageLocalOutput} from '../../../src/application/local-output.js';
import {prepareLocalProgram} from '../../../src/desktop/mcp-app.js';
import {defaultMachineProfile} from '../../../src/machines/machine-profile.js';
import {checkRotaryCollisions} from '../../../src/cam/rotary/rotary-collisions.js';
import {createFixtureCollisionQuery} from '../../../src/safety/fixtures.js';
import {createCollisionInspector,collisionLabel} from '../../../src/safety/simulation-alerts.js';
import {indexedInspection,cylindricalInspection,paintCollisionDrawing} from '../../../src/safety/collision-inspection.js';

const p={operation:'drill',tool:'drill',diameter:4,drillAngle:118,flute:15,drillCycle:'simple',drillRetract:2,
 top:0,safe:10,areaMode:'stock',originRef:'stock',limitBottomRef:'custom',limitBottomOffset:-3,
 resolution:.5,step:1,feed:300,rpm:3000,drillHoles:[{kind:'manual',xy:[10,10]}]};
const model=demoFaces();
const clamp={id:'clamp',name:'Clamp',type:'box',x:10,y:10,z:0,width:4,depth:4,height:4,clearance:.1};
const machine=defaultMachineProfile();
function calculate(input=p,fixture=clamp){
 const replies=[];
 globalThis.self={postMessage:(message,transfer=[])=>replies.push(structuredClone(message,{transfer}))};
 self.onmessage=worker;
 try{worker({data:{model,p:input,context:{machine},fixtures:[fixture],workerGeneration:1}});}
 finally{delete globalThis.self;}
 return replies.at(-1);
}
globalThis.self={};
await import('../../../src/workers/worker.js');
const worker=self.onmessage;
delete globalThis.self;
const banner={dataset:{}},doc={getElementById:id=>id==='sim-contact'?banner:{}};
const inspector=createCollisionInspector(doc);
const operation={id:1,name:'Test',selected:true,parameters:p,toolNumber:3};

test('a completed collision transfers only a non-executable drawing and reproduces the NC after correction',()=>{
 const reply=calculate();
 assert.ok(reply.error);
 const d=reply.inspection;
 assert.equal(d.state,'blocked-collision');
 assert.equal(reply.result,undefined);
 assert.equal(d.paths,undefined);
 assert.equal(d.p,undefined);
 assert.equal(d.hits[0].fixtureId,'clamp');
 assert.equal(d.hits[0].component,'cutter');
 assert.equal(d.hits[0].point.length,3);
 assert.ok(d.blocks[0] instanceof Float32Array);
 const strokes=[];
 const canvas={save(){},restore(){},setLineDash(){},beginPath(){},moveTo(){},lineTo(){},stroke(){strokes.push(this.strokeStyle);},
  arc(x,y){assert.ok(Number.isFinite(x)&&Number.isFinite(y));}};
 paintCollisionDrawing(canvas,x=>x,d);
 assert.ok(strokes.includes('#ff4048'));
 for(const lang of ['en','pt','es','fr','it','de','tr','ru','pl']){
  const label=collisionLabel(d,lang);
  assert.ok(label.includes('Clamp')&&!label.includes('undefined'));
 }
 assert.equal(new Set(['en','pt','es','fr','it','de','tr','ru','pl'].map(l=>collisionLabel(d,l))).size,9);
 const moved={...clamp,x:-20};
 const accepted=calculate(p,moved);
 assert.equal(accepted.inspection,undefined);
 assert.equal(gcode(accepted.result),gcode(generate(model,p,null,{machine,fixtures:[moved]})));
 assert.equal(calculate({...p,diameter:-1}).inspection,undefined);
});

test('blocked row cannot feed NC generation, multi-file output, assisted output, prior height or remaining stock',async()=>{
 const {inspection}=calculate();
 inspector.begin(inspection);
 const row={...operation,...inspector.blocked()};
 assert.equal(row.result,null);
 inspector.reset();
 assert.deepEqual(inspector.current([row],null,false,null,false),[inspection]);
 assert.equal(banner.hidden,false);
 assert.equal(banner.dataset.level,'collision');
 assert.throws(()=>createProgram([row]));
 const state={id:'P',name:'test',setupId:'A',identity:{},revision:2,model,entries:[row],fixtures:[clamp],
  machine,postProcessor:'mach3',options:{language:'en'},units:{display:'mm',output:'project'}};
 assert.throws(()=>prepareLocalProgram(state,{operationIds:[1]}),{code:'PATHS_REQUIRED'});
 for(const postProcessor of ['mach3','ddcs41','linuxcnc']){
  for(const preview of [true,false]){
   await assert.rejects(stageLocalOutput(()=>({...state,postProcessor}),{preview}),{code:'PATHS_REQUIRED'});
  }
 }
 assert.throws(()=>prepareMachiningContext({operation:'adaptive3d',restMachining:true},[row]));
 assert.throws(()=>withPreviousPlanarHeight({operation:'contours2d',contourHeight:'previous'},[row]));
 assert.deepEqual(inspector.current([{...row,staleReason:'changed'}],null,false,null,false),[]);
 assert.deepEqual(inspector.current([row,{...row,id:2,selected:false}],2,false,null,false),[inspection]);
 assert.deepEqual(inspector.current([row],1,true,null,false),[]);
 assert.deepEqual(inspector.current([{...row,collisionBlocked:false}],null,false,null,false),[]);
 assert.equal(banner.hidden,true);
});

test('save/reopen keeps the lock, never a toolpath or an untrusted inspection geometry',()=>{
 const blocked={...operation,...inspector.blocked(calculate().inspection)};
 const source={name:'Collision',modelName:'plate.stl',originalModel:model,rotation:[0,0,0],setup:{},
  draft:{parameters:p,toolNumber:3,collisionBlocked:true},operations:[blocked],fixtures:[clamp],tools:[]};
 const text=serializeProject(source);
 const reopened=parseProject(text);
 assert.equal(reopened.operations[0].collisionBlocked,true);
 assert.equal(reopened.draft.collisionBlocked,true);
 assert.equal(reopened.operations[0].inspection,undefined);
 assert.equal(reopened.operations[0].result,undefined);
 assert.ok(!text.includes('"blocks"'));
});

test('3+1 collision maps local spindle coordinates back into the model, with a separate wrapped inspection',()=>{
 const config={length:100,width:20,height:20,shape:'box',clearance:5,fixtureRadius:0,reverse:false};
 const rotaryA={side:'x-',chuck:{diameter:50,length:20},jaws:{count:3,width:6,height:10,depth:8,gripDiameter:20,phase:0}};
 const m={rotaryA,holderDiameter:8,holderLength:10};
 const program={p:{operation:'parallel',tool:'flat',diameter:2,flute:8,reach:14,shankDiameter:4,safe:20,rotaryAngle:90},
  origin:{position:[50,10,-10]}};
 const moves=()=>[{kind:'cut',a:[6,10,5],b:[7,10,5]}];
 const hit=checkRotaryCollisions({groups:[{angle:90,program}],safeZ:30},config,m,
  {createFixtureCollisionQuery,simulationMotionSegments:moves});
 assert.equal(hit.jaw,1);
 const drawing=indexedInspection(hit,program,moves);
 assert.deepEqual(drawing.hits[0].a,[6,10,5]);
 assert.equal(drawing.angle,90);
 assert.equal(indexedInspection({kind:'unsafe'},program,moves),undefined);
 const from=[6,0,9,0],to=[8,0,9,90];
 const wrapped=cylindricalInspection({...hit,from,to},{config:{...config,shape:'cylinder'},safeZ:30,moves:[{a:from,b:to}]});
 assert.deepEqual(wrapped.hits[0].point,[8,0,9]);
 assert.equal(wrapped.blocks[0].length,30*6);
 assert.equal(wrapped.cylinder.angle,90);
 assert.equal(wrapped.cylinder.operations,undefined);
});
