// @ts-check
import assert from 'node:assert/strict';
import test from 'node:test';
import {dxfPaths,dxfStockModel,prepareDXFDrawing,readDXF} from '../../../src/importers/dxf.js';
import {stepPocketFloorAt} from '../../../src/importers/step-profiles.js';
import {dxfPocketParameters} from '../../../src/cam/2d/contours-2d.js';
import {detectCavity} from '../../../src/cam/3d/cavity.js';
import {generate,gcode} from '../../../src/cam/engine.js';
import {parseProject,serializeProject} from '../../../src/projects/project.js';
import {remapProjectRegions} from '../../../src/projects/project-regions.js';
import {adaptive15Cases} from '../../helpers/adaptive15-cases.mjs';

const rectangle=(x,y,u,v)=>[0,'LWPOLYLINE',90,4,70,1,10,x,20,y,10,u,20,y,10,u,20,v,10,x,20,v];
const circle=(x,y,r)=>[0,'CIRCLE',10,x,20,y,40,r];
function drawing(...entities){
 const text=[0,'SECTION',2,'ENTITIES',...entities.flat(),0,'ENDSEC',0,'EOF'].join('\n');
 return dxfStockModel(prepareDXFDrawing(readDXF(text),{unit:'mm',thickness:12,name:'plate.dxf'}));
}
const vector=drawing(rectangle(0,0,140,108),rectangle(8,8,62,46),circle(24,30,7),circle(46,23,5),
 rectangle(8,62,62,100),rectangle(85,76.5,125,85.5),circle(105,27,19));
const [frame,pocket,left,right,upper]=dxfPaths(vector.dxf);
const area={operation:'adaptive2d',areaMode:'dxf-profile',dxfProfileIds:[pocket.id]};
const grouped={...area,dxfPocketIslands:[{id:pocket.id,islands:[left.id,right.id]}]};
const picker=()=>import('../../../src/geometry/vector-pockets.js');

test('#43A · a new drawing pocket preserves its two direct islands, without changing legacy profiles',()=>{
 const legacy=dxfPocketParameters(vector,area).areaCavities;
 assert.equal(legacy.length,1);
 assert.equal(legacy[0].loops.length,1);
 const regions=dxfPocketParameters(vector,grouped).areaCavities;
 assert.equal(regions.length,1);
 assert.deepEqual(regions[0].bounds,{min:[8,8],max:[62,46]});
 assert.equal(regions[0].loops.length,3);
 assert.deepEqual(regions[0].loops[0],legacy[0].loops[0]);
 for(const islands of [[left.id],[left.id,left.id],[upper.id,right.id],[frame.id],[]]){
  assert.throws(()=>dxfPocketParameters(vector,{...area,dxfPocketIslands:[{id:pocket.id,islands}]}));
 }
});

test('#43A · pick inside a frame, toggle separate regions and reject touching, crossing and duplicate loops',async()=>{
 const {vectorPocketAt,toggleVectorPocket}=await picker();
 const id=vectorPocketAt(vector,[35,27]);
 assert.equal(id,pocket.id);
 const one=toggleVectorPocket(vector,{dxfProfileIds:[]},id);
 assert.deepEqual(one.dxfProfileIds,[pocket.id]);
 assert.deepEqual(one.dxfPocketIslands,grouped.dxfPocketIslands);
 const two=toggleVectorPocket(vector,one,vectorPocketAt(vector,[35,81]));
 assert.deepEqual(two.dxfProfileIds,[pocket.id,upper.id]);
 assert.deepEqual(dxfPocketParameters(vector,{...area,...two}).areaCavities.map(c=>c.loops.length),[3,1]);
 assert.deepEqual(toggleVectorPocket(vector,two,upper.id),one);
 assert.deepEqual(toggleVectorPocket(vector,one,pocket.id).dxfProfileIds,[]);
 assert.throws(()=>toggleVectorPocket(vector,one,left.id));
 assert.throws(()=>toggleVectorPocket(vector,one,frame.id));
 assert.throws(()=>vectorPocketAt(vector,[8,27]));
 assert.throws(()=>vectorPocketAt(vector,[145,27]));
 assert.throws(()=>vectorPocketAt(vector,[3,3]));
 assert.throws(()=>dxfPocketParameters(vector,{...grouped,dxfProfileIds:[pocket.id,frame.id]}));
 for(const other of [rectangle(0,1,8,4),rectangle(-1,1,8,4),rectangle(0,0,30,30)]){
  const bad=drawing(rectangle(0,0,30,30),other);
  assert.throws(()=>vectorPocketAt(bad,[15,15]));
  assert.throws(()=>toggleVectorPocket(bad,{dxfProfileIds:[]},0));
 }
});

test('#43A · SVG stroke-only paths retain island geometry even when no SVG fill is painted',async()=>{
 const {vectorPocketAt,toggleVectorPocket}=await picker();
 const svg=structuredClone(vector);
 svg.dxf.sourceFormat='svg';
 svg.dxf.vectorPaths=dxfPaths(vector.dxf).map(({id,segmentIds})=>({
  first:id,count:segmentIds.length,closed:true,group:id,rule:'none'
 }));
 const picked=toggleVectorPocket(svg,{dxfProfileIds:[]},vectorPocketAt(svg,[35,27]));
 assert.deepEqual(picked.dxfPocketIslands,grouped.dxfPocketIslands);
 assert.equal(dxfPocketParameters(svg,{...area,...picked}).areaCavities[0].loops.length,3);
});

test('#43A · grouped picks survive save, reopen and edit, reject stale IDs and clear when a drawing changes',()=>{
 const parameters={...grouped,adaptive2dStrategy:'engagement',adaptive2dMotion:'hybrid',tool:'flat',diameter:4,step:1,depth:1};
 const job={name:'Plate',originalModel:vector,setup:{},tools:[],draft:{parameters,toolNumber:1},
  operations:[{id:1,name:'Pocket',toolNumber:1,parameters}]};
 const broken=structuredClone(job);
 broken.operations[0].parameters.dxfPocketIslands[0].islands.pop();
 assert.throws(()=>serializeProject(broken));
 const raw=serializeProject(job);
 const saved=parseProject(raw);
 for(const item of [saved.draft,...saved.operations]){
  assert.deepEqual(item.parameters.dxfPocketIslands,grouped.dxfPocketIslands);
  assert.equal(dxfPocketParameters(saved.originalModel,item.parameters).areaCavities[0].loops.length,3);
 }
 assert.equal(serializeProject(saved),raw);
 const missing=JSON.parse(raw);
 delete missing.operations[0].parameters.dxfPocketIslands;
 assert.throws(()=>parseProject(JSON.stringify(missing)));
 const file=JSON.parse(raw);
 file.operations[0].parameters.dxfPocketIslands[0].islands.pop();
 assert.throws(()=>parseProject(JSON.stringify(file)));
 const changed=remapProjectRegions(vector,drawing(rectangle(0,0,20,20)),parameters);
 assert.equal(changed.needsAreaReview,true);
 assert.deepEqual(changed.parameters.dxfProfileIds,[]);
 assert.equal(changed.parameters.dxfPocketIslands,undefined);
});

test('#43A · plate #15 isolates the same two bosses in STEP, mesh and drawing toolpaths',async()=>{
 const {meshPocketOutlines,meshPocketFloor}=await import('../../../src/ui/pocket-selection.js');
 const cases=await adaptive15Cases();
 const {model,p,options}=cases.find(f=>f.id==='islands');
 const floors=cases.slice(0,4).map(f=>f.p.cadPocket);
 const floor=stepPocketFloorAt(floors,model,[35,27]);
 assert.equal(floor.matchKey,p.cadPocket.matchKey);
 assert.equal(stepPocketFloorAt([...floors,floor],model,[35,27]),null);
 assert.equal(stepPocketFloorAt(floors,model,[24,30]),null);
 const mesh={size:model.size,triangles:model.triangles};
 const openings=meshPocketOutlines(mesh);
 assert.equal(openings.length,4);
 const cavity=detectCavity(mesh,{x:35,y:27});
 assert.deepEqual(openings.find(c=>c.loops.length===3)?.loops,cavity.loops);
 assert.equal(meshPocketFloor(mesh,cavity),-5);
 const {cadPocket,...common}=p;
 const {adaptiveCAD,...settings}=options;
 const jobs=[
  [model,{...common,cadPocket:floor},options],
  [mesh,{...common,areaMode:'cavity',areaCavities:[cavity]},settings],
  [vector,{...common,...grouped,contourDepthMode:'fixed',contourDepth:4.5},settings]
 ];
 for(const [part,parameters,context] of jobs){
  const result=generate(part,parameters,undefined,context);
  assert.ok(result.paths.length);
  assert.ok(gcode(result,context).length);
  for(const row of result.paths)for(let i=0;i<row.length;i++){
   const [x,y]=row[i];
   assert.ok(x>=10&&x<=60&&y>=10&&y<=44);
   const [u,v]=row[i-1]??row[i];
   const dx=x-u,dy=y-v;
   for(const {x:cx,y:cy,r} of cases.find(f=>f.id==='islands').pockets[0].islands){
    const t=Math.min(1,Math.max(0,((cx-u)*dx+(cy-v)*dy)/(dx*dx+dy*dy||1)));
    assert.ok(Math.hypot(u+dx*t-cx,v+dy*t-cy)>=r+2);
   }
  }
 }
});

test('#43A · the frame requires an explicit edge even with a dimension line or a circular boundary',async()=>{
 const {vectorPocketAt}=await picker();
 const line=[0,'LINE',10,41,20,50,11,45,21,52];
 for(const outer of [circle(20,20,20),rectangle(0,0,40,40)]){
  const model=drawing(outer,circle(20,20,6),line);
  assert.throws(()=>vectorPocketAt(model,[20,6]),/borda/);
  assert.equal(vectorPocketAt(model,[20,20]),dxfPaths(model.dxf)[1].id);
 }
});

test('#43A · branched linework cannot hide a closed inner wire, separate construction lines are harmless',async()=>{
 const {toggleVectorPocket}=await picker();
 const line=(x,y,u,v)=>[0,'LINE',10,x,20,y,11,u,21,v];
 const outer=rectangle(0,0,30,30);
 const model=drawing(outer,line(4,4,12,4),line(12,4,12,12),line(12,12,4,12),line(4,12,4,4),line(4,4,2,2));
 assert.equal(dxfPaths(model.dxf)[1].kind,'branched');
 assert.throws(()=>toggleVectorPocket(model,{dxfProfileIds:[]},0),/ramifica/);
 const clean=drawing(outer,line(31,34,40,50));
 assert.deepEqual(toggleVectorPocket(clean,{dxfProfileIds:[]},0).dxfProfileIds,[0]);
});

test('#43A · both roughing strategies keep the same islands when switching or reselecting on the edge',async()=>{
 const {pickDrawingPocket}=await import('../../../src/ui/pocket-selection.js');
 const nearest=([x,y],chains)=>({distance:chains[0].some(p=>p[0]===x&&p[1]===y)?0:Infinity});
 for(const operation of ['contours2d','adaptive2d']){
  const p={...area,operation,dxfProfileIds:[]};
  const select=previous=>pickDrawingPocket(vector,previous,point=>point,nearest,8,8);
  const first=select(p);
  assert.deepEqual(first.dxfPocketIslands,grouped.dxfPocketIslands);
  const empty=select({...p,...first});
  assert.deepEqual(empty.dxfProfileIds,[]);
  const again=select({...p,...empty});
  for(const strategy of ['contours2d','adaptive2d']){
   const selected=dxfPocketParameters(vector,{...p,...again,operation:strategy});
   assert.equal(selected.areaCavities[0].loops.length,3);
  }
 }
});

test('#43A · a protected island cannot cover the point used to validate the selected pocket',async()=>{
 const {toggleVectorPocket}=await picker();
 const model=drawing(rectangle(0,0,50,30),rectangle(2,.0005,48,26));
 const selected=toggleVectorPocket(model,{dxfProfileIds:[]},0);
 const [region]=dxfPocketParameters(model,{...area,...selected}).areaCavities;
 assert.ok(region.seed[1]>0&&region.seed[1]<.0005);
});

test('#43A · hover, selection, islands and available outlines have distinct visual states without changing a pick',async()=>{
 const {paintPocketSelection,pocketPointer}=await import('../../../src/ui/pocket-selection.js');
 const {areaCavities}=dxfPocketParameters(vector,{...grouped,dxfProfileIds:[pocket.id,upper.id]});
 const floor={...areaCavities[0],matchKey:'A',planeZ:-5};
 const pointed={...areaCavities[1],matchKey:'B',planeZ:-5};
 const other={...areaCavities[1],matchKey:'C',planeZ:-4};
 const strokes=[];
 const fills=[];
 const ctx={save(){},restore(){},beginPath(){},moveTo(){},lineTo(){},closePath(){},
  setLineDash(dash){this.dash=dash;},stroke(){strokes.push([this.strokeStyle,this.dash]);},fill(rule){fills.push(rule);}};
 const canvas={getBoundingClientRect:()=>({left:20,top:30})};
 const p={operation:'adaptive2d',areaMode:'cad-pocket',cadPocket:floor};
 const before=structuredClone(p);
 const view={canvas,ctx,project:pt=>pt,p,model:{},picking:true,getFloors:()=>[floor,pointed,other],
  hitFloor:(x,y,preview)=>x===35&&y===81&&preview?pointed:null};
 pocketPointer(canvas,{clientX:55,clientY:111});
 paintPocketSelection(view);
 assert.equal(new Set(strokes.map(([color])=>color)).size,4);
 assert.equal(strokes.filter(([,dash])=>dash?.length).length,2);
 assert.deepEqual(fills,['evenodd','evenodd']);
 assert.deepEqual(p,before);
 pocketPointer(canvas);
 fills.length=0;
 paintPocketSelection(view);
 assert.deepEqual(fills,['evenodd']);
});

test('#43A · input-specific guidance and Z use the active units and origin, with no invented floor on a drawing',async()=>{
 const {showPocketSelection}=await import('../../../src/ui/pocket-selection.js');
 const {getProjectUnit,setProjectUnit}=await import('../../../src/ui/units.js');
 const {INTERFACE_LANGUAGES,translateText}=await import('../../../src/i18n/i18n.js');
 const elements={};
 const $=id=>elements[id]??={};
 const origin={position:[10,0,20.4]};
 const floor={loops:[[],[],[]],planeZ:-5};
 const options={$,operation:'adaptive2d',model:{},origin,selected:[floor],step:true,mode:'cad-pocket'};
 const previous=getProjectUnit();
 try{
  setProjectUnit('in');
  showPocketSelection(options);
  assert.match($('area-summary').textContent,/Z-1 in/);
  assert.match($('pocket-usage-hint').textContent,/faces/);
  const step=$('pocket-usage-hint').textContent;
  setProjectUnit('mm');
  showPocketSelection(options);
  assert.match($('area-summary').textContent,/Z-25\.400 mm/);
  showPocketSelection({...options,mode:'cavity',step:false,selected:[]});
  const mesh=$('pocket-usage-hint').textContent;
  assert.match(mesh,/vista superior/);
  showPocketSelection({...options,mode:'dxf-profile',model:vector,selected:[pocket.id],groups:grouped.dxfPocketIslands});
  assert.doesNotMatch($('area-summary').textContent,/Z/);
  assert.match($('area-summary').textContent,/Ilhas preservadas · 2/);
  const vectorHint=$('pocket-usage-hint').textContent;
  for(const language of INTERFACE_LANGUAGES)if(language!=='pt'){
   for(const key of [step,mesh,vectorHint,'Bolsões selecionados','Z do fundo'])assert.notEqual(translateText(key,language),key);
  }
 }finally{setProjectUnit(previous);}
});

test('#43A · unclosed SVG subpaths and separate lines that form an inner cycle cannot disappear',async()=>{
 const {toggleVectorPocket}=await picker();
 for(const split of [true,false]){
  const model=drawing(rectangle(0,0,40,40),rectangle(10,10,20,20));
  model.dxf.sourceFormat='svg';
  for(const edge of model.dxf.segments)delete edge.ring;
  const path=(first,count,closed)=>({first,count,closed,group:first,rule:'none'});
  model.dxf.vectorPaths=[path(0,4,true),...(split?[4,5,6,7].map(i=>path(i,1,false)):[path(4,4,false)])];
  assert.equal(dxfPaths(model.dxf).filter(p=>p.kind==='closed').length,1);
  assert.throws(()=>toggleVectorPocket(model,{dxfProfileIds:[]},0),/Feche/);
 }
});
