// @ts-check
import assert from 'node:assert/strict';
import test from 'node:test';
import {assemblyCamModel} from '../../../src/assembly/assembly-cam.js';
import {createAssembly,addAssemblyModel,replaceAssemblySource} from '../../../src/assembly/assembly.js';
import {photoBlock} from '../../../src/images/photo-vcarve.js';
import {serializeProject,parseProject,checkAssemblyBudget} from '../../../src/projects/project.js';
import {createConfigurationBook,stageConfigurationImport,stageConfigurationModels} from '../../../src/projects/project-configurations.js';

function document(width){
 const source={key:'mesh-'+width,name:'panel-'+width+'.stl',size:684,lastModified:0};
 return {name:'Panel',modelName:source.name,originalModel:photoBlock(width,10,4),source,rotation:[0,0,0],
  setup:{marginX:1},draft:{parameters:{operation:'parallel'},toolNumber:1},operations:[],tools:[]};
}
function fixture(){
 const active=document(10),idle=document(12),replacement=document(15);
 const book=createConfigurationBook();
 book.items[0].name='Front';
 book.items.push({id:crypto.randomUUID(),name:'Back',state:idle});
 // Exercise the real serializer, then inject a size rejection at its boundary.
 // The controller must still own the original source and all inactive states.
 function refuse(check){
  return proposal=>{
   const reopened=parseProject(serializeProject(proposal));
   assert.deepEqual(reopened.configurations[1].state.originalModel,idle.originalModel);
   check(reopened.configurations[0].state);
   throw Error('Projeto maior que 64 MB.');
  };
 }
 return {book,active,replacement,refuse};
}
test('new STL and unlinked replacements preflight every setup before publishing a change',()=>{
 const {book,active,replacement,refuse}=fixture();
 const saved=structuredClone({book,active});
 const {originalModel:model,modelName:name,source}=replacement;
 const reject=refuse(state=>assert.deepEqual(state.originalModel,model));
 assert.throws(()=>stageConfigurationImport(book,model,name,source,()=>active,reject),/64 MB/);
 const changes=[{before:{id:null,model:active.originalModel,source:active.source},after:{model,source}}];
 assert.throws(()=>stageConfigurationModels(book,changes,null,()=>active,reject),/64 MB/);
 assert.deepEqual({book,active},saved);
});
test('adding an assembly source includes the unchanged root and inactive setups in the same preflight',()=>{
 const {book,active,replacement,refuse}=fixture();
 active.assembly=createAssembly({model:active.originalModel,source:active.source,size:[80,30,10]});
 const saved=structuredClone({book,active});
 const next=addAssemblyModel(active.assembly,{model:replacement.originalModel,source:replacement.source});
 const unchanged=active.assembly.sources.map(before=>({before,after:before}));
 const reject=refuse(state=>{
  assert.equal(state.assembly.sources.length,2);
  assert.deepEqual(state.assembly.sources[1].model,replacement.originalModel);
 });
 assert.throws(()=>stageConfigurationModels(book,unchanged,next,()=>active,reject),/64 MB/);
 assert.deepEqual({book,active},saved);
});
test('a single setup and unchanged assembly sources skip the additional serialization',()=>{
 const {book,active}=fixture();
 const {originalModel:model,source}=active;
 const shouldSkip=()=>assert.fail('unexpected project capture or serialization');
 const single=createConfigurationBook();
 assert.equal(stageConfigurationImport(single,model,source.name,source,shouldSkip,shouldSkip),single);
 const assembly=createAssembly({model,source});
 const unchanged=assembly.sources.map(before=>({before,after:before}));
 assert.equal(stageConfigurationModels(book,unchanged,assembly,shouldSkip,shouldSkip),book);
});

test('preflight for unlinked assemblies remaps stale selections before checking the proposed project',()=>{
 const {book,active}=fixture();
 const previous=createAssembly({model:active.originalModel,source:active.source,size:[40,30,10]});
 const before=previous.sources[0];
 active.assembly=previous;
 const parameters={operation:'parallel',assemblyIds:['i1'],areaMode:'faces',areaFaces:[11]};
 active.operations=[{name:'Finish',id:1,parameters,toolNumber:1}];
 const model={...active.originalModel,triangles:active.originalModel.triangles.slice(0,4)};
 const next=replaceAssemblySource(previous,before.id,{model,source:active.source});
 const update={previous,previousModel:assemblyCamModel(previous),model:assemblyCamModel(next)};
 const changes=[{before,after:next.sources[0]}];
 let saved;
 stageConfigurationModels(book,changes,next,()=>active,proposal=>{saved=serializeProject(proposal);},update);
 const reopened=parseProject(saved);
 assert.equal(reopened.originalModel.triangles.length,4);
 assert.equal(reopened.operations[0].needsAreaReview,true);
 assert.deepEqual(reopened.operations[0].parameters.areaFaces,[]);
 assert.deepEqual(active.operations[0].parameters.areaFaces,[11]);
});
test('independent continuous setups use the active editor proposal without invoking linked CAD updates',()=>{
 const {book,active,replacement}=fixture();
 active.workbench='continuous';
 const before={id:null,model:active.originalModel,source:active.source};
 const after={model:replacement.originalModel,source:replacement.source};
 const draftRegion={parameters:{operation:'parallel',feed:450},needsAreaReview:false};
 let saved;
 const serialize=proposal=>{saved=serializeProject(proposal);};
 stageConfigurationModels(book,[{before,after}],null,()=>active,serialize,{draftRegion,updated:[]});
 const reopened=parseProject(saved);
 assert.deepEqual(reopened.originalModel,replacement.originalModel);
 assert.equal(reopened.draft.parameters.feed,450);
});
test('the 64 MiB file limit includes retained chamfer selections, not only assembly source sizes',()=>{
 function plate(count){
  const block=photoBlock(20,10,4);
  return {...block,triangles:Array.from({length:count},(_,i)=>block.triangles[i%block.triangles.length])};
 }
 const active=document(20);
 active.originalModel=plate(500000);
 const previous=createAssembly({model:active.originalModel,source:active.source,size:[80,50,10]});
 active.assembly=previous;
 const next=addAssemblyModel(previous,{model:plate(190000),name:'secondary.stl'});
 assert.equal(checkAssemblyBudget(next),next);
 const changes=[{before:previous.sources[0],after:next.sources[0]}];
 const update={previous,previousModel:assemblyCamModel(previous),model:assemblyCamModel(next)};
 const book=createConfigurationBook();
 const stage=()=>stageConfigurationModels(book,changes,next,()=>active,()=>assert.fail('full mesh serialization'),update);
 assert.equal(stage(),book);
 const areaFaces=Array.from({length:250000},(_,i)=>i);
 const parameters={operation:'chamfer',tool:'vbit',diameter:6,tipDiameter:.2,vAngle:90,flute:2.9,reach:20,
  assemblyIds:['i1'],areaMode:'faces',areaFaces};
 active.operations=[{name:'Chamfer',id:1,parameters,toolNumber:1}];
 assert.throws(stage,/64 MB/);
 assert.equal(active.assembly.sources.length,1);
 assert.equal(active.operations[0].parameters.areaFaces.length,250000);
});

test('a larger replacement in a standalone setup must leave room for retained selections',()=>{
 const active=document(20);
 const rows=active.originalModel.triangles;
 const mesh=count=>({size:active.originalModel.size,triangles:Array.from({length:count},(_,i)=>rows[i%rows.length])});
 active.originalModel=mesh(250000);
 const before={id:null,model:active.originalModel,source:active.source};
 const after={model:mesh(500000),source:{...active.source,size:25000084}};
 const areaFaces=Array.from({length:250000},(_,i)=>i);
 const parameters={operation:'parallel',tool:'ball',areaMode:'faces',areaFaces};
 active.operations=Array.from({length:12},(_,i)=>({id:i+1,name:'Finish',parameters,toolNumber:1}));
 const update={draftRegion:{parameters:active.draft.parameters,needsAreaReview:false},updated:active.operations};
 const book=createConfigurationBook();
 const serialize=()=>assert.fail('a standalone replacement must not allocate Base64 copies');
 assert.throws(()=>stageConfigurationModels(book,[{before,after}],null,()=>active,serialize,update),/64 MB/);
 assert.equal(active.originalModel,before.model);
 assert.equal(active.operations[0].parameters.areaFaces,areaFaces);
});

// A deterministic tile longer than the LZ4 look-back window keeps these
// independent assets incompressible without materializing 700k distinct rows.
function variedPlate(width,count){
 const {size,triangles:tile}=photoBlock(width,10,4);
 let seed=width;
 function fraction(){
  seed=(Math.imul(seed,1664525)+1013904223)>>>0;
  return seed/4294967296;
 }
 while(tile.length<2048){
  const row=Array.from({length:9},(_,i)=>(fraction()+fraction()/4294967296)*size[i%3]*(i%3===2?-1:1));
  tile.push(row);
 }
 tile.forEach(row=>Object.freeze(row));
 const triangles=Object.freeze(Array.from({length:count},(_,i)=>tile[i%tile.length]));
 return {size,triangles};
}
test('two individually valid STL sources cannot exceed the actual 64 MiB file across independent setups',()=>{
 const {book,active,replacement}=fixture();
 const inactive=book.items[1].state;
 inactive.originalModel=variedPlate(12,350000);
 inactive.source.size=84+350000*50;
 const model=variedPlate(15,360000);
 const source={...replacement.source,size:84+360000*50};
 const stage=()=>stageConfigurationImport(book,model,source.name,source,()=>active,serializeProject);
 assert.throws(stage,/Projeto maior que 64 MB/);
 assert.equal(active.originalModel.triangles.length,12);
 assert.equal(book.items[1].state,inactive);
});
