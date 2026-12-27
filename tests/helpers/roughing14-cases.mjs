import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import initializeOCCT from 'occt-import-js';
import {CAD_TOLERANCE_MM,convertCADMesh,encodeSTEPSource} from '../../src/importers/model-import.js';
import {stepPocketFloorAt,stepPocketFloorsForModel} from '../../src/importers/step-profiles.js';
import {readDXF,prepareDXFDrawing,dxfStockModel,dxfPaths} from '../../src/importers/dxf.js';
import {defaultMachineProfile} from '../../src/machines/machine-profile.js';

// Issue #14. Simulation inputs only. All outlines are in G54 mm from the
// front-left corner of the stock top. The nominal floor is 5 mm below it.
const base={
 operation:'contours2d',tool:'flat',diameter:4,flute:18,reach:24,shankDiameter:4,
 feed:1000,plunge:333.333,rpm:13000,safe:5,step:1.6,depth:2.5,allowance:.5,
 marginX:0,marginY:0,top:0,bottomMargin:0,originRef:'stock',originPoint:0,originZ:'stock-top',originAxis:'x+',
 limitTopRef:'stock-top',limitTopOffset:0,limitBottomRef:'stock-top',limitBottomOffset:-5,
 contourMultiLayer:true,contourOrder:'cavity',direction:'x',pathControl:'continuous',
 meshMode:'adaptive',meshTolerance:.1,resolution:.4
};
const polygon=(...vertices)=>vertices.map(([x,y])=>({x,y}));
const rect=(l,b,r,t)=>polygon([l,b],[r,b],[r,t],[l,t]);
const pocket=(outer,...islands)=>({outer,islands});
function fixture(id,model,pockets,selection){
 const options={machine:defaultMachineProfile(),postProcessor:'mach3',fixtures:[]};
 return {id,model,pockets,p:{...base,...selection},options};
}

async function reference(){
 const bytes=readFileSync(new URL('../fixtures/roughing14-pocket.step',import.meta.url));
 const occt=await initializeOCCT();
 const {model,translationMM}=convertCADMesh(occt.ReadStepFile(bytes,{
  linearUnit:'millimeter',linearDeflectionType:'absolute_value',linearDeflection:CAD_TOLERANCE_MM,angularDeflection:.25
 }));
 const source={format:'step',step:encodeSTEPSource(Uint8Array.from(bytes).buffer,translationMM)};
 const floor=stepPocketFloorAt(stepPocketFloorsForModel(source,model,model),model,[50,27]);
 assert.deepEqual(model.size,[70,54,12]);
 assert.equal(floor.planeZ,-5);
 assert.deepEqual(floor.bounds,{min:[8,8],max:[62,46]});
 assert.equal(floor.loops.length,2);
 const island={x:28,y:30,r:7};
 for(const [x,y] of floor.loops[1])assert.ok(Math.abs(Math.hypot(x-island.x,y-island.y)-island.r)<1e-6);
 return fixture('step',model,[pocket(rect(8,8,62,46),island)],{areaMode:'cad-pocket',cadPocket:floor});
}

// Synthetic DXFs include a non-selected stock rectangle to keep the same
// origin after import. DXF fixed depth is the actual cut depth (no CAD floor).
function dxf(id,pockets,width=70){
 const loops=[rect(0,0,width,54),...pockets.flatMap(({outer,islands})=>[outer,...islands])];
 const entities=loops.flatMap(loop=>Array.isArray(loop)?
  [0,'LWPOLYLINE',90,loop.length,70,1,...loop.flatMap(({x,y})=>[10,x,20,y])]:
  [0,'CIRCLE',10,loop.x,20,loop.y,40,loop.r]);
 const raw=[0,'SECTION',2,'ENTITIES',...entities,0,'ENDSEC',0,'EOF',''].join('\n');
 const model=dxfStockModel(prepareDXFDrawing(readDXF(raw),{unit:'mm',thickness:12,name:id+'.dxf'}));
 const profiles=dxfPaths(model.dxf).filter(path=>!path.segmentIds.includes(0));
 assert.equal(profiles.length,loops.length-1);
 return fixture(id,model,pockets,{areaMode:'dxf-profile',dxfProfileIds:profiles.map(path=>path.id),
  contourDepthMode:'fixed',contourDepth:5-base.allowance});
}

// Closed DXF profiles represent independent pockets. Model the islands as
// physical bosses in a mesh and select one cavity with two interior loops.
function islands(){
 const outer=rect(8,8,62,46),bosses=[rect(17,24,27,34),rect(41,15,51,25)];
 const triangles=[];
 const quad=(a,b,c,d)=>triangles.push([...a,...b,...c],[...a,...c,...d]);
 const xyz=(loop,z)=>loop.map(({x,y})=>[x,y,z]);
 const stock=rect(0,0,70,54);
 quad(...xyz(stock,-12).reverse());
 for(const [loop,bottom] of [[stock,-12],[outer.slice().reverse(),-5],...bosses.map(loop=>[loop,-5])]){
  const low=xyz(loop,bottom),high=xyz(loop,0);
  for(let i=0;i<4;i++){const j=(i+1)%4;quad(low[i],low[j],high[j],high[i]);}
 }
 const xs=[0,8,17,27,41,51,62,70],ys=[0,8,15,24,25,34,46,54];
 for(let i=1;i<xs.length;i++)for(let j=1;j<ys.length;j++){
  const x=xs[i-1],y=ys[j-1];
  const inside=loop=>x>=loop[0].x&&x<loop[2].x&&y>=loop[0].y&&y<loop[2].y;
  quad(...xyz(rect(x,y,xs[i],ys[j]),inside(outer)&&!bosses.some(inside)?-5:0));
 }
 const cavity={loops:[outer,...bosses].map(loop=>loop.map(({x,y})=>[x,y])),
  planeZ:0,seed:[50,35],bounds:{min:[8,8],max:[62,46]}};
 return fixture('islands',{size:[70,54,12],triangles},[pocket(outer,...bosses)],{areaMode:'cavity',areaCavities:[cavity]});
}

export async function roughingCases(){
 return [
  await reference(),
  dxf('circular',[pocket({x:35,y:27,r:19})]),
  dxf('irregular',[pocket(polygon([8,8],[54,8],[62,16],[62,32],[45,32],[45,46],[20,46],[8,34]))]),
  islands(),
  dxf('separated',[pocket(rect(8,10,38,44)),pocket(rect(208,10,238,44))],246)
 ];
}
