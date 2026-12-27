import assert from 'node:assert/strict';
import test from 'node:test';
import {getOperationPreset,getOperationPresetMaterials,projectToolKey,resolvePresetTool} from '../../../src/tools/operation-presets.js';
import {defaultLibraryTools,serializeToolLibrary,TOOL_LIBRARY_KEY} from '../../../src/tools/tool-library.js';
import {syncToolPresets} from '../../../src/tools/preset-library.js';

const tools=defaultLibraryTools(),flat=tools.find(tool=>tool.tool==='flat'),drill=tools.find(tool=>tool.tool==='drill');
const stored=new Map([[TOOL_LIBRARY_KEY,serializeToolLibrary(tools)]]);
const storage={getItem:key=>stored.get(key)??null,setItem:(key,value)=>{stored.set(key,value);}};
syncToolPresets(storage,tools);

test('a linked library tool must still fit the operation',()=>{
 const linked=operation=>({...flat,operation,libraryToolId:flat.id});
 assert.equal(resolvePresetTool(linked('parallel'),tools)?.id,flat.id);
 for(const operation of ['drill','tap','thread','chamfer'])assert.equal(resolvePresetTool(linked(operation),tools),null,operation);
 assert.equal(resolvePresetTool({...flat,operation:'parallel',libraryToolId:'removed'},tools),null);
});
test('an unlinked cutter is recognized only when one library tool has the same geometry',()=>{
 const cutter={...flat,operation:'parallel',libraryToolId:undefined};
 const twin={...structuredClone(flat),id:'twin'},others=tools.filter(tool=>tool.id!==flat.id&&tool.tool!=='flat');
 assert.equal(resolvePresetTool(cutter,[...others,flat])?.id,flat.id);
 assert.equal(resolvePresetTool(cutter,[...others,flat,twin]),null);
});
test('presets explain a missing tool and never apply to engraving',()=>{
 const missing={...drill,operation:'parallel',libraryToolId:'removed'};
 assert.match(getOperationPreset('softwood',missing,storage).blocked,/Aplique uma fresa cadastrada/);
 assert.deepEqual(getOperationPresetMaterials(missing,storage),[]);
 assert.deepEqual(getOperationPresetMaterials({...flat,operation:'vcarve',libraryToolId:flat.id},storage),[]);
 const materials=getOperationPresetMaterials({...flat,operation:'parallel',libraryToolId:flat.id},storage);
 assert.ok(materials.some(({id,label})=>id==='aluminum'&&label==='Alumínio'),JSON.stringify(materials));
});
test('one project tool number stands for one exact cutter',()=>{
 const base={toolNumber:1,tool:'vbit',diameter:6,flute:10,tipDiameter:.2,vAngle:60,feed:900,plunge:300,rpm:12000};
 assert.equal(projectToolKey(base),projectToolKey({...base,flutes:2}),'two flutes is the stored default');
 for(const change of [{vAngle:90},{tipDiameter:.1},{diameter:8},{rpm:10000},{shankDiameter:6},{toolNumber:2}])
  assert.notEqual(projectToolKey(base),projectToolKey({...base,...change}),JSON.stringify(change));
 assert.equal(projectToolKey({...base,tool:'flat',vAngle:60}),projectToolKey({...base,tool:'flat',vAngle:90}),'an unused field does not split the tool');
});
