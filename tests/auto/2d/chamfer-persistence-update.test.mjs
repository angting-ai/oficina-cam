import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import initializeOCCT from 'occt-import-js';
import {CAD_TOLERANCE_MM,convertCADMesh,encodeSTEPSource} from '../../../src/importers/model-import.js';
import {stepProfilesForModel} from '../../../src/importers/step-profiles.js';
import {chamferCADId,chamferSelections} from '../../../src/cam/2d/chamfer-geometry.js';
import {assemblyCamModel} from '../../../src/assembly/assembly-cam.js';
import {assemblyCAD} from '../../../src/assembly/assembly-cad.js';
import {assemblyChamferLines} from '../../../src/assembly/assembly-chamfer.js';
import {photoBlock} from '../../../src/images/photo-vcarve.js';
import {updateConfigurationCAD} from '../../../src/projects/configuration-cad-update.js';
import {remapProjectRegions} from '../../../src/projects/project-regions.js';
import {loadConfigurationState,serializeProject,parseProject} from '../../../src/projects/project.js';
import {rotateModel} from '../../../src/cam/engine.js';

const occt=await initializeOCCT();
function revision(name,prefix='closed-profile-'){
 const file=readFileSync(new URL('../../fixtures/'+prefix+name+'.step',import.meta.url));
 const {model,translationMM}=convertCADMesh(occt.ReadStepFile(file,{linearUnit:'millimeter',
  linearDeflectionType:'absolute_value',linearDeflection:CAD_TOLERANCE_MM,angularDeflection:.25}));
 return {model,source:{key:'fixture',name:name+'.step',format:'step',lastModified:0,size:file.length,
  step:encodeSTEPSource(Uint8Array.from(file).buffer,translationMM)}};
}
const {model,source}=revision('hole'),edited=revision('hole-edited');
const circle=stepProfilesForModel(source,model,model).find(p=>p.z===0&&p.circle);
const base={operation:'chamfer',areaMode:'cad-profile',cadProfile:circle,tool:'vbit',diameter:6,tipDiameter:.2,
 vAngle:90,flute:2.9,reach:20,safe:5,top:0,blankConfirmed:true,chamferAutoChain:false,chamferAutoSide:true,
 chamferMode:'sharp',chamferDimension:'depth',chamferDepth:.4,chamferTipOffset:.2,chamferPasses:2,
 millDirection:'conventional',profileLineSide:'left',silhouetteSide:'inside'};
function project(parameters,assembly){
 return {name:'Edges',originalModel:model,source,rotation:[0,0,0],tools:[],assembly,
  draft:{parameters,toolNumber:1,editingId:1,editingDirty:true},
  operations:[{id:1,name:'Edges',parameters,toolNumber:1,result:{p:parameters}}]};
}
const reopen=state=>parseProject(serializeProject(state));
const entries=state=>[state.draft,...state.operations];

test('Opening a project rejects inserted points on a straight STEP edge and the closing span of a rounded pocket',()=>{
 for(const name of ['plate','rounded-pocket']){
  const part=revision(name,'chamfer-'),{model,source}=part;
  const [outer,wall]=stepProfilesForModel(source,model,model);
  const single=name==='plate',target=single?outer:wall;
  const parameters={...base,chamferAutoChain:true,chamferSides:[{id:chamferCADId(target),side:single?'outside':'inside'}],
   cadProfile:single?outer:undefined,cadProfiles:single?undefined:[outer,wall]};
  const state={...project(parameters),originalModel:model,source},raw=serializeProject(state);
  assert.equal(serializeProject(parseProject(raw)),raw);
  const data=JSON.parse(raw);
  for(const {parameters:p} of entries(data)){
   if(single)p.cadProfile.points.splice(2,0,[65.5,.02]);
   else p.cadProfiles[1].points.push([40,9.97]);
  }
  const blocked=parseProject(JSON.stringify(data));
  for(const saved of [blocked,reopen(blocked)])for(const item of entries(saved)){
   assert.equal(item.needsAreaReview,true);
   assert.equal(item.parameters.blankConfirmed,false);
   assert.equal(item.parameters.chamferSides,undefined);
   assert.equal(item.parameters.cadProfiles,undefined);
   assert.deepEqual(item.parameters.cadProfile,single?undefined:outer);
  }
 }
});

test('A rotated STEP profile is checked in its saved frame, including when a deferred setup first opens',()=>{
 const rotation=[0,0,90],view=rotateModel(model,rotation);
 const cadProfile=stepProfilesForModel(source,model,view).find(p=>p.circle&&p.z===0);
 const state={...project({...base,cadProfile}),rotation},stale=structuredClone(state);
 stale.operations[0].parameters=structuredClone(stale.operations[0].parameters);
 stale.operations[0].parameters.cadProfile.points[12][1]+=.005;
 const id='87b1e33e-d98a-4a05-ac42-000000000001',other='87b1e33e-d98a-4a05-ac42-000000000002';
 const raw=serializeProject({...state,activeConfigurationId:id,configurations:[{id,name:'A',state},{id:other,name:'B',state:stale}]});
 const saved=parseProject(raw,{lazyConfigurations:true});
 assert.deepEqual(saved.operations[0].parameters.cadProfile,cadProfile);
 const loaded=loadConfigurationState(saved.configurations[1].state);
 assert.equal(loaded.draft.needsAreaReview,false);
 assert.equal(loaded.draft.parameters.blankConfirmed,true);
 assert.equal(loaded.operations[0].needsAreaReview,true);
 assert.equal(loaded.operations[0].parameters.blankConfirmed,false);
 assert.equal(loaded.operations[0].parameters.cadProfile,undefined);
});

test('A resized STEP opening keeps editable settings but needs fresh preparation even without a side override',()=>{
 const state=reopen(project(base));
 const updated=updateConfigurationCAD(state,null,edited.model,edited.source);
 for(const {parameters:p,needsAreaReview} of entries(reopen(updated))){
  assert.ok(Math.abs(p.cadProfile.circle.radius-11)<1e-6);
  assert.equal(p.blankConfirmed,false);
  assert.equal(needsAreaReview,true);
  for(const key of ['chamferAutoChain','chamferAutoSide','chamferDimension','chamferDepth','chamferTipOffset',
   'chamferPasses','millDirection','profileLineSide','silhouetteSide'])assert.equal(p[key],base[key],key);
 }
 const same=revision('hole');
 for(const item of entries(updateConfigurationCAD(state,null,same.model,same.source))){
  assert.equal(item.needsAreaReview,false);
  assert.equal(item.parameters.blankConfirmed,true);
 }
});

test('A closed CAD side cannot be recovered from a key whose saved geometry disagrees with the previous source',()=>{
 const cadProfile=structuredClone(circle);
 cadProfile.circle.center[0]+=1;
 for(const q of cadProfile.points)q[0]+=1;
 const p={...base,cadProfile,chamferSides:[{id:chamferCADId(cadProfile),side:'inside'}]};
 for(const item of entries(reopen(updateConfigurationCAD(project(p),null,model,source)))){
  assert.equal(item.needsAreaReview,true);
  assert.equal(item.parameters.blankConfirmed,false);
  assert.equal(item.parameters.chamferSides,undefined);
  assert.equal(item.parameters.cadProfile,undefined);
 }
});

test('An implicit selection keeps preparation only if its complete outline is unchanged',()=>{
 const before=photoBlock(20,10,8),after=photoBlock(24,10,8);
 const p={...base,areaMode:'silhouette'};delete p.cadProfile;
 const unchanged=remapProjectRegions(before,structuredClone(before),p);
 assert.equal(unchanged.needsAreaReview,false);
 assert.equal(unchanged.parameters.blankConfirmed,true);
 const resized=remapProjectRegions(before,after,p);
 assert.equal(resized.needsAreaReview,true);
 assert.equal(resized.parameters.blankConfirmed,false);
 // A stale choice already matching the new rim cannot spring back to life.
 const [{id}]=chamferSelections(after,p);
 const changed=remapProjectRegions(before,after,{...p,chamferSides:[{id,side:'outside'}]});
 assert.equal(changed.needsAreaReview,true);
 assert.equal(changed.parameters.chamferSides,undefined);
 assert.equal(changed.parameters.blankConfirmed,false);
});

test('Changing one assembly source preserves verified picks from another instance and keeps the whole job blocked',()=>{
 const assembly={size:[140,60,10],selectedId:'i1',sources:[{id:'s1',name:'STEP',model,source},
  {id:'s2',name:'Plate',model:photoBlock(20,10,8)}],instances:[
  {id:'i1',name:'STEP',sourceId:'s1',rotation:[0,0,90],position:[2,3,1]},
  {id:'i10',name:'Plate',sourceId:'s2',rotation:[0,0,0],position:[82,3,1]}]};
 const scene=assemblyCamModel(assembly),assemblyIds=['i1','i10'];
 const cadProfile=assemblyCAD(assembly,scene).profiles(['i1']).find(p=>p.circle&&Math.abs(p.z+1)<1e-6);
 const line=assemblyChamferLines(assembly,scene,['i10']).find(l=>l.a[2]===-1);
 const sides=[{id:'i1:'+chamferCADId(cadProfile),side:'inside'},{id:line.id,side:'right'}];
 const p={...base,assemblyIds,cadProfile,profileLines:[line],chamferSides:sides};
 const state=reopen(project(p,assembly));
 const bad=JSON.parse(serializeProject(state));
 bad.operations[0].parameters.cadProfile.points[2][0]+=.01;
 const blocked=parseProject(JSON.stringify(bad));
 assert.equal(blocked.draft.needsAreaReview,false);
 assert.equal(blocked.operations[0].needsAreaReview,true);
 assert.equal(blocked.operations[0].parameters.blankConfirmed,false);
 assert.deepEqual(blocked.operations[0].parameters.profileLines,[line]);
 assert.deepEqual(blocked.operations[0].parameters.chamferSides,[sides[1]]);
 assert.equal(blocked.operations[0].parameters.areaMode,'model-lines');
 for(const [id,next,keep] of [['s1',edited,1],['s2',{model:photoBlock(21,10,8)},0]]){
  const changed=updateConfigurationCAD(state,id,next.model,next.source);
  for(const item of entries(reopen(changed))){
   assert.equal(item.needsAreaReview,true);
   assert.equal(item.parameters.blankConfirmed,false);
   assert.deepEqual(item.parameters.assemblyIds,assemblyIds);
   assert.deepEqual(item.parameters.chamferSides,[sides[keep]]);
   assert.deepEqual(item.parameters.cadProfile,keep?undefined:cadProfile);
   assert.deepEqual(item.parameters.profileLines,keep?[line]:undefined);
   assert.equal(item.parameters.areaMode,keep?'model-lines':'cad-profile');
  }
 }
});
