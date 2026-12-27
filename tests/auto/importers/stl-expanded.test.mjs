// @ts-check
import assert from 'node:assert/strict';
import test from 'node:test';
import {parseSTL,generate,gcode,rotateModel} from '../../../src/cam/engine.js';
import {photoBlock} from '../../../src/images/photo-vcarve.js';
import {exportBinarySTL} from '../../../src/importers/stl-export.js';
import {parseProject,serializeProject,checkAssemblyBudget,validateOperationParameters} from '../../../src/projects/project.js';
import {createIndexedGeometry,indexedDefaults} from '../../../src/cam/rotary/rotary-geometry.js';
import {createAssembly,addAssemblyModel,duplicateInstance,instanceGeometry} from '../../../src/assembly/assembly.js';
import {assemblyCamModel} from '../../../src/assembly/assembly-cam.js';
import {assemblyKernelBounds,assemblyKernelSweep} from '../../../src/assembly/assembly-kernel.js';
import {mcpOperationSchema,validateMCPInput} from '../../../src/desktop/mcp-schema.js';

const limit=500000;
const small=photoBlock(20,10,4);
const source={key:'mesh',name:'panel.stl',size:84+limit*50,lastModified:0};
const parameters={operation:'face',tool:'flat',diameter:4,flute:45,reach:60,shankDiameter:4,
 step:1.5,safe:7,feed:800,plunge:150,rpm:10000,resolution:.5,depth:2,allowance:0,
 direction:'x',faceExtension:3,facePattern:'zigzag',pathControl:'continuous',top:1,marginX:1,marginY:1};
function state(originalModel){
 const areaFaces=[originalModel.triangles.length-1];
 return {name:'Panel',modelName:source.name,source,originalModel,setup:{marginX:1},
  draft:{parameters:{operation:'parallel',tool:'ball',areaMode:'faces',areaFaces},toolNumber:1},operations:[],tools:[]};
}
// Two 498 x 251 grids plus the eight wall triangles make exactly 500,000.
function densePlate(){
 const triangles=small.triangles.slice(4);
 for(const z of [0,-4])for(let j=0;j<251;j++)for(let i=0;i<498;i++){
  const x=i*20/498,y=j*10/251,u=(i+1)*20/498,v=(j+1)*10/251;
  if(z===0)triangles.push([x,y,z,u,y,z,u,v,z],[x,y,z,u,v,z,x,v,z]);
  else triangles.push([x,y,z,u,v,z,u,y,z],[x,y,z,x,v,z,u,v,z]);
 }
 return {size:small.size,triangles};
}
function indexedPaths(m){
 const cfg={...indexedDefaults(m),length:30,width:14,height:14,clearance:5};
 const geo=createIndexedGeometry(m,[0,0,0],cfg,rotateModel);
 return generate(geo.pose(90).model,geo.parameters({...parameters,rotaryAngle:90})).paths;
}
test('500k binary STL preserves the last face, NC and 3+1 paths across a project roundtrip',()=>{
 const bytes=exportBinarySTL(densePlate());
 assert.equal(bytes.byteLength,25000084);
 const imported=parseSTL(bytes);
 const expected=gcode(generate(imported,parameters));
 assert.equal(expected,gcode(generate(small,parameters)));
 const saved=serializeProject(state(imported));
 assert.ok(saved.length>=limit*96&&saved.length<=64*1024*1024);
 const reopened=parseProject(saved);
 assert.equal(reopened.originalModel.triangles.length,limit);
 assert.deepEqual(reopened.originalModel.triangles.at(-1),imported.triangles.at(-1));
 assert.deepEqual(reopened.draft.parameters.areaFaces,[limit-1]);
 assert.equal(gcode(generate(reopened.originalModel,parameters)),expected);
 assert.deepEqual(indexedPaths(reopened.originalModel),indexedPaths(small));
});
test('legacy projects keep their original geometry, selections and NC',()=>{
 const doc=JSON.parse(serializeProject(state(small)));
 doc.version=1;
 const reopened=parseProject(JSON.stringify(doc));
 assert.deepEqual(reopened.originalModel,small);
 assert.deepEqual(reopened.draft.parameters.areaFaces,[small.triangles.length-1]);
 assert.equal(gcode(generate(reopened.originalModel,parameters)),gcode(generate(small,parameters)));
});
test('MCP and project validation accept index 499999, reject 500000 and respect the actual mesh',()=>{
 const selection={areaMode:'faces',areaFaces:[limit-1]};
 const schema=mcpOperationSchema('parallel');
 validateMCPInput(selection,schema);
 validateOperationParameters({operation:'parallel',...selection},limit);
 assert.throws(()=>validateMCPInput({...selection,areaFaces:[limit]},schema));
 assert.throws(()=>validateOperationParameters({operation:'parallel',...selection},limit-1));
});
function plateWithRows(count){
 return {...small,triangles:Array.from({length:count},(_,i)=>small.triangles[i%small.triangles.length])};
}
test('large assembly sources keep exact JS bounds and a 64 MiB budget shared by copies',()=>{
 const model=plateWithRows(limit);
 assert.equal(assemblyKernelBounds(model.triangles,[]),null);
 assert.equal(assemblyKernelSweep({xy:new Float64Array(6*limit)},0,0,1,1,0,false),null);
 const assembly=createAssembly({model,source,rotation:[0,0,90],size:[80,50,10]});
 assert.deepEqual(instanceGeometry(assembly,assembly.instances[0]).size,[10,20,4]);
 const copy=duplicateInstance(assembly,assembly.selectedId);
 assert.equal(checkAssemblyBudget(copy).sources.length,1);
});
test('500k + 190k distinct assembly sources fit the project and generate a facing toolpath after reopen',()=>{
 const model=plateWithRows(limit);
 const assembly=createAssembly({model,source,size:[80,50,10]});
 const add=count=>addAssemblyModel(assembly,{model:plateWithRows(count),name:'second.stl'});
 assert.throws(()=>checkAssemblyBudget(add(200000)),/64 MB/);
 const next=checkAssemblyBudget(add(190000));
 const saved=serializeProject({...state(model),assembly:next});
 const reopened=parseProject(saved);
 const composite=assemblyCamModel(reopened.assembly);
 assert.equal(composite.assemblyLimited,false);
 assert.equal(composite.triangles.length,690000);
 assert.deepEqual(composite.assemblyIssues,{outside:[],overlaps:[]});
 const result=generate(composite,{...parameters,marginX:0,marginY:0,top:0,faceMultiPass:false});
 assert.ok(result.paths.length);
 assert.deepEqual(result.p.assemblyIds,['i1','i2']);
});
test('larger STL meshes do not raise CAD, OBJ or relief limits in assemblies or projects',()=>{
 const model=plateWithRows(250001);
 for(const patch of [{format:'step'},{format:'iges'},{format:'obj'},{format:'image'},{reliefEditor:{}}]){
  assert.throws(()=>createAssembly({model,source:{...source,...patch}}),/assembly.model/);
 }
 for(const patch of [{format:'iges'},{format:'obj',objUnit:'mm'}]){
  assert.throws(()=>serializeProject({...state(model),source:{...source,...patch}}),/muito grande/);
 }
});
