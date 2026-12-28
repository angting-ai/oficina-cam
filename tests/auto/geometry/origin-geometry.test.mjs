import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import initializeOCCT from 'occt-import-js';
import {convertCADMesh,encodeSTEPSource,CAD_TOLERANCE_MM} from '../../../src/importers/model-import.js';
import {readDXF,prepareDXFDrawing,dxfStockModel} from '../../../src/importers/dxf.js';
import {svgCircleData,svgPathData} from '../../../src/importers/svg-curves.js';
import {createAssembly,duplicateInstance} from '../../../src/assembly/assembly.js';
import {assemblyCamModel} from '../../../src/assembly/assembly-cam.js';
import {rotateModel,generate,gcode} from '../../../src/cam/engine.js';
import {parseProject,serializeProject,loadConfigurationState} from '../../../src/projects/project.js';
import {updateConfigurationCAD} from '../../../src/projects/configuration-cad-update.js';
import {ncMotionRecords} from '../../helpers/nc-test-parser.mjs';
import {originPoints,originHits,originReference,reviewOrigin,assertOriginReady} from '../../../src/geometry/origin-geometry.js';

const occt=await initializeOCCT();
function read(name){
 const bytes=Uint8Array.from(readFileSync(new URL('../../fixtures/closed-profile-'+name+'.step',import.meta.url)));
 const raw=occt.ReadStepFile(bytes,{linearUnit:'millimeter',linearDeflectionType:'absolute_value',
  linearDeflection:CAD_TOLERANCE_MM,angularDeflection:.25});
 const {model,translationMM}=convertCADMesh(raw,{cadTessellationToleranceMM:CAD_TOLERANCE_MM});
 const source={key:name,name:name+'.step',format:'step',size:bytes.length,lastModified:0,step:encodeSTEPSource(bytes.buffer,translationMM)};
 return {model,source};
}
const {model,source}=read('hole'),removed=read('hole-removed'),rotation=[0,0,90],turned=rotateModel(model,rotation);
const points=originPoints(source,model,turned);
const near=(a,b)=>a.length===b.length&&a.every((v,i)=>Math.abs(v-b[i])<1e-6);
const pick=(list,kind,x,y,z=0)=>list.find(p=>p.kind===kind&&near([...p.center,p.z],[x,y,z]));
const setupFor=p=>({originRef:'custom',originX:p.center[0],originY:p.center[1],originZ:'custom',originZValue:-2.54,
 originPoint:4,originAxis:'y-',originGeometry:originReference(p)});
const roundtrip=state=>parseProject(serializeProject(state));
const documentFor=setup=>({name:'Origin',modelName:source.name,originalModel:model,source,rotation,setup,
 draft:{toolNumber:1,parameters:{operation:'parallel',tool:'ball',areaMode:'stock'}},operations:[],tools:[]});

test('only real STEP vertices, spans and circular geometry survive rotations and source translations',()=>{
 assert.notDeepEqual(source.step.translationMM,[0,0,0]);
 assert.ok(pick(points,'vertex',40,50));
 assert.ok(pick(points,'midpoint',20,50));
 assert.ok(pick(points,'hole',23,27));
 assert.equal(points.some(p=>['#257','#99','#230'].includes(p.key)),false,'trim seam of a full cylinder');
 assert.deepEqual(originPoints(null,model,model).map(p=>p.kind),['hole']);
 assert.deepEqual(originPoints({...source,step:{...source.step,data:''}},model,model),[]);
 assert.deepEqual(originPoints(source,removed.model,removed.model),[]);
 const mismatch=createAssembly({model:removed.model,source});
 assert.deepEqual(originPoints(source,removed.model,assemblyCamModel(mismatch),mismatch),[]);
 const extra=atob(source.step.data)+"\n#9801=ADVANCED_FACE('',(#97),#144,.T.);";
 assert.deepEqual(originPoints({...source,step:{...source.step,data:btoa(extra)}},model,model),[]);
 const rounded=read('rounded'),snaps=originPoints(rounded.source,rounded.model,rounded.model);
 assert.ok(snaps.some(p=>p.kind==='arc'));
 assert.ok(snaps.some(p=>p.kind==='midpoint'&&p.center.some(v=>Math.abs(Math.round(v)-v)>.01)));
 assert.ok(snaps.length<rounded.model.triangles.length);
});

test('active occurrence only, retaining its identity across unrelated selection changes',()=>{
 const layout=duplicateInstance(createAssembly({model,source,rotation,size:[140,90,20],position:[2,3,8]}),'i1');
 layout.instances[1].position=[60,7,8];
 const view=assemblyCamModel(layout);
 const placed=originPoints(source,model,view,layout);
 assert.ok(pick(placed,'midpoint',80,57,-4));
 assert.ok(pick(placed,'vertex',100,57,-4));
 assert.equal(pick(placed,'hole',25,30,-4),undefined);
 const setup=setupFor(pick(placed,'hole',83,34,-4));
 const other={...layout,selectedId:'i1'};
 assert.deepEqual(reviewOrigin(setup,source,model,view,other),setup);
 const moved=structuredClone(other);
 moved.instances[1].position[0]+=2;
 const stale=reviewOrigin(setup,source,model,assemblyCamModel(moved),moved);
 assert.equal(stale.originGeometry.stale,true);
 assert.deepEqual([stale.originX,stale.originY],[83,34]);
 assert.throws(()=>assertOriginReady(stale));
 assert.deepEqual(reviewOrigin(stale,source,model,view,layout),stale);
});

test('DXF POINT, exact arc midpoint, center and native segments, excluding ellipse approximation and circle seams',()=>{
 const data=[0,'SECTION',2,'ENTITIES',0,'LINE',10,10,20,20,11,60,21,20,0,'POINT',10,13.125,20,25.675,
  0,'ARC',10,20,20,30,40,3,50,0,51,90,0,'CIRCLE',10,40,20,30,40,5,
  0,'ELLIPSE',10,50,20,30,11,3,21,0,40,.5,0,'ENDSEC',0,'EOF'];
 const drawing=prepareDXFDrawing(readDXF(data.join('\n')),{name:'datum.dxf',unit:'mm',thickness:5});
 const dxf=dxfStockModel(drawing),list=originPoints(null,dxf,dxf);
 assert.ok(pick(list,'point',3.125,5.675));
 assert.ok(pick(list,'endpoint',0,0));
 assert.ok(pick(list,'midpoint',25,0));
 assert.ok(pick(list,'arc',10,10));
 assert.ok(pick(list,'midpoint',10+3*Math.SQRT1_2,10+3*Math.SQRT1_2));
 assert.ok(pick(list,'circle',30,10));
 assert.equal(list.some(p=>p.center[0]>31&&p.center[1]>0),false);
 const state={...documentFor(setupFor(pick(list,'point',3.125,5.675))),source:null,originalModel:dxf,rotation:[0,0,0],
  draft:{toolNumber:1,parameters:{operation:'trace',tool:'flat',areaMode:'dxf-profile'}}};
 const reopened=roundtrip(state);
 assert.deepEqual(reopened.setup,state.setup);
 assert.deepEqual(originPoints(null,reopened.originalModel,reopened.originalModel),list);
});

test('SVG circles never expose artificial diameter ends, arc points come from signed sweep, no Bezier samples',()=>{
 const matrix=[1,0,0,1,0,0],circle=svgCircleData(25,5,4,matrix);
 const paths=[circle,...svgPathData('M0 0 A5 5 0 0 1 10 0 M30 0 Q35 15 40 0',matrix)];
 const segments=[],vectorPaths=paths.map(({edges,closed,approximated},group)=>{
  const first=segments.length;
  segments.push(...edges);
  return {first,count:edges.length,closed,group,rule:'none',...(approximated?{approximated:true}:{})};
 });
 const parsed={segments,vectorPaths,unit:'mm',sourceFormat:'svg'};
 const dxf=dxfStockModel(prepareDXFDrawing(parsed,{name:'datum.svg',unit:'mm',thickness:5}));
 const list=originPoints(null,dxf,dxf);
 assert.ok(pick(list,'circle',25,10));
 assert.ok(pick(list,'arc',5,5));
 assert.ok(pick(list,'midpoint',5,0));
 assert.equal(list.some(p=>p.center[0]>15&&p.kind!=='circle'),false);
});

test('pixel tolerance, occlusion by other parts and ties cannot be resolved by array order',()=>{
 const project=([x,y,z])=>[x*10,y*10,z];
 const a={kind:'vertex',center:[1,1],z:0},b={...a,center:[2,1]};
 const hits=(x,triangles=[])=>originHits({points:[a,b],rims:[],project,model:{triangles}},x,10);
 assert.deepEqual(hits(1),[]);
 assert.deepEqual(hits(11),[a]);
 assert.equal(hits(15).length,2);
 assert.deepEqual(hits(10,[[0,0,2,4,0,2,0,4,2]]),[]);
 assert.deepEqual(hits(10,[[0,0,-2,4,0,-2,0,4,-2]]),[a]);
});

test('legacy XY, protected reference round trip, stale rotation and linked replacement preserve original XY',()=>{
 const setup=setupFor(pick(points,'hole',23,27)),state=documentFor(setup);
 const old={...setup};
 delete old.originGeometry;
 assert.deepEqual(roundtrip(documentFor(old)).setup,old);
 assert.deepEqual(roundtrip(state).setup,setup);
 const saved=JSON.parse(serializeProject(state));
 for(const corrupt of [null,{},true,{...setup.originGeometry,stale:'false'},{...setup.originGeometry,point:[23,27,null]}]){
  assert.throws(()=>parseProject(JSON.stringify({...saved,setup:{...setup,originGeometry:corrupt}})));
 }
 assert.throws(()=>parseProject(JSON.stringify({...saved,setup:old})));
 const stale=reviewOrigin(setup,source,model,model);
 assert.equal(stale.originGeometry.stale,true);
 assert.equal(setup.originGeometry.stale,undefined);
 assert.throws(()=>assertOriginReady(stale));
 const changed=updateConfigurationCAD(state,null,removed.model,removed.source);
 assert.equal(changed.setup.originGeometry.stale,true);
 assert.deepEqual(roundtrip(changed).setup,stale);
 assert.doesNotThrow(()=>assertOriginReady(old));
});

test('all three posts express the same physical drill in mm and inches',()=>{
 const setup=setupFor(pick(points,'midpoint',20,50));
 const p={...setup,marginX:0,marginY:0,top:0,bottomMargin:0,operation:'drill',tool:'drill',areaMode:'stock',drillCycle:'simple',diameter:4,drillRetract:1,drillAngle:118,
  flute:20,reach:40,resolution:.5,safe:8,feed:900,plunge:200,rpm:8000,limitTopRef:'stock-top',limitBottomRef:'model-bottom',
  drillHoles:[{kind:'manual',xy:[23,27]}]};
 const result=generate(turned,p);
 assert.deepEqual(result.paths,generate(turned,{...p,originRef:'stock',originGeometry:undefined}).paths);
 for(const postProcessor of ['mach3','grbl','linuxcnc'])for(const outputUnit of ['mm','in']){
  const code=gcode(result,{postProcessor,outputUnit}),scale=outputUnit==='in'?25.4:1;
  const {moves}=ncMotionRecords(code.split('\n'));
  assert.ok(moves.some(([mode,x,y,z])=>mode==='G1'&&Math.hypot(x*scale-23,y*scale-3,z*scale+5.46)<.004),postProcessor+' '+outputUnit);
 }
});

test('inactive geometry bindings survive compact setup books, lazy hydration, and independent work offsets',()=>{
 const first=documentFor(setupFor(pick(points,'midpoint',20,50)));
 const second=documentFor({originRef:'custom',originX:7,originY:11});
 const id=i=>'87b1e33e-d98a-4a05-ac42-'+String(i).padStart(12,'0');
 for(const compact of [false,true]){
  const operations=Array.from({length:compact?20:0},(_,i)=>({
   id:i+1,name:'Top surface finishing '+i,toolNumber:1,parameters:{...first.draft.parameters,diameter:4,feed:950,depth:0.5}
  }));
  const configurations=[{name:'A',id:id(1),state:{...first,operations},workOffset:'G59'},
   {name:'B',id:id(2),state:second,workOffset:'G55'}];
  const raw=serializeProject({...second,activeConfigurationId:id(2),configurations});
  if(compact)assert.ok(JSON.parse(raw).configurations[0].state.packedState);
  for(const lazyConfigurations of [false,true]){
   const book=parseProject(raw,{lazyConfigurations});
   assert.deepEqual(book.setup,second.setup);
   const [a,b]=book.configurations;
   assert.equal(a.workOffset,'G59');
   assert.equal(b.workOffset,'G55');
   const state=loadConfigurationState(a.state);
   assert.deepEqual(state.setup,first.setup);
   assert.deepEqual(loadConfigurationState(b.state).setup,second.setup);
   assert.deepEqual(roundtrip(book).configurations[0].state.setup,first.setup);
  }
 }
});

test('a legacy DXF line has no evidence distinguishing it from a spline chord',()=>{
 const dxf={segments:[{a:[0,0],b:[20,0]},{a:[8,4],b:[8,4],c:[5,4],r:3,t:0,s:2*Math.PI,full:true}]};
 const old=dxfStockModel(dxf),list=originPoints(null,old,old);
 assert.deepEqual(list.map(p=>p.kind),['circle']);
});
