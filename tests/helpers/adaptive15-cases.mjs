import {readFileSync} from 'node:fs';
import initializeOCCT from 'occt-import-js';
import {CAD_TOLERANCE_MM,convertCADMesh,encodeSTEPSource} from '../../src/importers/model-import.js';
import {stepPocketFloorAt,stepPocketFloorsForModel} from '../../src/importers/step-profiles.js';
import {adaptive2DSTEPFloor,adaptive2DSTEPFootprint} from '../../src/cam/adaptive/adaptive-2d-cad.js';
import {detectCavity} from '../../src/cam/3d/cavity.js';
import {defaultMachineProfile} from '../../src/machines/machine-profile.js';

// Issue #15, simulation only. The analytic outlines in G54 mm are independent
// of the tessellation used to plan the cuts. Each operation starts in solid stock.
const base={
 operation:'adaptive2d',adaptive2dStrategy:'engagement',adaptive2dMotion:'hybrid',pathControl:'exact',
 adaptive2dHelixDiameter:2,adaptive2dRampAngle:2,restMachining:false,
 tool:'flat',diameter:4,flutes:4,flute:18,reach:24,shankDiameter:4,
 feed:1000,plunge:333.333,rpm:13000,safe:5,step:1.6,depth:2.5,allowance:.5,
 marginX:0,marginY:0,top:0,bottomMargin:0,originRef:'stock',originPoint:0,originZ:'stock-top',originAxis:'x+',
 limitTopRef:'stock-top',limitTopOffset:0,limitBottomRef:'stock-top',limitBottomOffset:-5,
 direction:'x',meshMode:'adaptive',meshTolerance:.1,resolution:.4
};
const polygon=(...vertices)=>vertices.map(([x,y])=>({x,y}));
const rect=(l,b,r,t)=>polygon([l,b],[r,b],[r,t],[l,t]);
function fixture(id,model,outer,islands,selection,extra={}){
 const options={machine:defaultMachineProfile(),postProcessor:'mach3',fixtures:[],...extra};
 return {id,model,pockets:[{outer,islands}],p:{...base,...selection},options};
}

function stepPart(occt,file){
 const bytes=readFileSync(new URL('../fixtures/'+file,import.meta.url));
 const {model,translationMM}=convertCADMesh(occt.ReadStepFile(bytes,{
  linearUnit:'millimeter',linearDeflectionType:'absolute_value',linearDeflection:CAD_TOLERANCE_MM,angularDeflection:.25
 }));
 const source={format:'step',step:encodeSTEPSource(Uint8Array.from(bytes).buffer,translationMM)};
 const floors=stepPocketFloorsForModel(source,model,model);
 const obstacleTriangles=adaptive2DSTEPFootprint(source,model,model,-5).triangles;
 function select(id,xy,outer,...islands){
  const cadPocket=stepPocketFloorAt(floors,model,xy);
  const floor=adaptive2DSTEPFloor(source,model,model,cadPocket);
  return fixture(id,model,outer,islands,{areaMode:'cad-pocket',cadPocket},{adaptiveCAD:{floor,obstacleTriangles}});
 }
 return {model,select};
}

function mesh(id,model,x,y,outer){
 const cavity=detectCavity(model,{x,y});
 return fixture(id,model,outer,[],{areaMode:'cavity',areaCavities:[cavity]});
}

// Closed L-shaped mesh. Adjacent tiles share their edges at the floor,
// top and underside. Add a wall only at a change in height or a stock edge.
function irregular(){
 const xs=[0,8,48,80,88],ys=[0,8,34,58,66],triangles=[];
 function height(i,j){
  if(i<0||j<0||i>=4||j>=4)return -12;
  const pocket=(i===1&&(j===1||j===2))||(i===2&&j===1);
  return pocket?-5:0;
 }
 const quad=(a,b,c,d)=>triangles.push([...a,...b,...c],[...a,...c,...d]);
 for(let i=0;i<4;i++)for(let j=0;j<4;j++){
  const tile=rect(xs[i],ys[j],xs[i+1],ys[j+1]),z=height(i,j);
  const corners=h=>tile.map(({x,y})=>[x,y,h]);
  const top=corners(z);
  quad(...top);
  quad(...corners(-12).reverse());
  for(const [k,low] of [height(i,j-1),height(i+1,j),height(i,j+1),height(i-1,j)].entries()){
   if(low>=z)continue;
   const bottom=corners(low),next=(k+1)%4;
   quad(bottom[k],bottom[next],top[next],top[k]);
  }
 }
 return mesh('irregular',{size:[88,66,12],triangles},28,33,polygon([8,8],[80,8],[80,34],[48,34],[48,58],[8,58]));
}

export async function adaptive15Cases(){
 const occt=await initializeOCCT();
 const plate=stepPart(occt,'adaptive15-plate.step'),single=stepPart(occt,'roughing14-pocket.step');
 const slot=()=>rect(85,76.5,125,85.5);
 return [
  plate.select('rectangle',[35,81],rect(8,62,62,100)),
  plate.select('slot',[105,81],slot()),
  plate.select('islands',[35,27],rect(8,8,62,46),{x:24,y:30,r:7},{x:46,y:23,r:5}),
  plate.select('circle',[105,27],{x:105,y:27,r:19}),
  single.select('single',[50,27],rect(8,8,62,46),{x:28,y:30,r:7}),
  irregular(),
  mesh('mesh-slot',plate.model,105,81,slot())
 ];
}
