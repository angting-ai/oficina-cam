// @ts-check
import {roughingCases} from './roughing14-cases.mjs';
import {adaptive15Cases} from './adaptive15-cases.mjs';
import {pocket42} from './adaptive42.mjs';
import {open39Case} from './open39-cases.mjs';
import {plate} from './roughing-3d-lead-model.mjs';

const names=['step','islands','irregular','slot','round','through','blind','deep','terrace','ridge'];
export const roughingIds=names.flatMap(name=>[name+'-a',name+'-b']);
const rectangle=(x,y,u,v)=>[[x,y],[u,y],[u,v],[x,v]].map(([x,y])=>({x,y}));
const region=(outer,z,islands=[])=>({outer,z,islands});
const quad=(triangles,a,b,c,d)=>triangles.push([...a,...b,...c],[...a,...c,...d]);

// Extruded section. The sampled cylindrical face and the adjacent plane share their crest.
function ridge(){
 const section=[[0,-4],[6,-4],[12,0]];
 for(let i=1;i<=32;i++){
  const t=i*Math.PI/64;
  section.push([12+4*Math.sin(t),4*Math.cos(t)-4]);
 }
 section.push([24,-4]);
 const triangles=[];
 for(let i=1;i<section.length;i++){
  const [x,z]=section[i-1], [u,h]=section[i];
  quad(triangles,[x,0,z],[u,0,h],[u,16,h],[x,16,z]);
 }
 return {model:{size:[24,16,4],triangles},section};
}

// Two nested floors with a rectangular boss through both sections.
function terrace(){
 const xs=[0,3,12,18,26,33,36],ys=[0,3,10,16,23,26];
 const triangles=[];
 function level(i,j){
  if(i<0||i>=6||j<0||j>=5)return -8;
  if(!i||i===5||!j||j===4||i===2&&j===2)return 0;
  return i===4?-2:-5;
 }
 for(let i=0;i<6;i++)for(let j=0;j<5;j++){
  const z=level(i,j);
  const corners=h=>rectangle(xs[i],ys[j],xs[i+1],ys[j+1]).map(({x,y})=>[x,y,h]);
  const top=corners(z);
  quad(triangles,...top);
  quad(triangles,...corners(-8).reverse());
  for(const [k,h] of [level(i,j-1),level(i+1,j),level(i,j+1),level(i-1,j)].entries()){
   if(h>=z)continue;
   const b=corners(h),n=(k+1)%4;
   quad(triangles,b[k],b[n],top[n],top[k]);
  }
 }
 const floor=(x,z)=>region(rectangle(3,3,x,23),z,[rectangle(12,10,18,16)]);
 return {model:{size:[36,26,8],triangles},regions:[floor(33,-2),floor(26,-5)]};
}

let conventional,adaptive;
async function part(name,b){
 if(['step','islands','irregular','slot'].includes(name)){
  const slot=name==='slot';
  const list=slot?await (adaptive??=adaptive15Cases()):await (conventional??=roughingCases());
  const {model,p,pockets,options}=list.find(f=>f.id===name);
  const patch=b?{diameter:6,shankDiameter:6,step:1.2,allowance:.3}:{};
  if(b&&name==='irregular')Object.assign(patch,{contourDepth:4.7,leads:{enabled:true,reverse:true}});
  if(b&&slot)Object.assign(patch,{adaptive2dStrategy:'auto'});
  const context={machine:options.machine,...slot?{adaptiveCAD:options.adaptiveCAD}:{}};
  return {model,p:{...p,...patch},context,regions:pockets.map(q=>({...q,z:-5}))};
 }
 if(name==='round'){
  const {model,p}=pocket42({r:5,...b?{d:6,step:1.5,strategy:'engagement'}:{}});
  if(b)p.allowance=.35;
  const outline=p.areaCavities[0].loops[0].map(([x,y])=>({x,y}));
  return {model,p,regions:[region(outline,-7)]};
 }
 if(name==='through'||name==='blind'){
  const both=name==='through';
  const mode=both?(b?'2d-auto':'2d-trochoidal'):(b?'3d-regular':'3d-pure');
  const {model,p,options,regions}=open39Case(both?'both':'one',mode);
  const diameter=both?5:7;
  if(b)Object.assign(p,{diameter,shankDiameter:diameter,step:1.5,allowance:.3,...both?{}:{adaptiveLoad:1.5}});
  const {x0,y0,x1,y1,z}=regions[0];
  const outer=rectangle(x0,y0,x1,y1);
  return {model,p,context:{machine:options.machine},regions:[{...region(outer,z),open:both?[1,3]:[3]}]};
 }
 const diameter=b?5:4,step=b?1.2:.8,allowance=b?.35:.2;
 const p={operation:'adaptive3d',tool:'flat',diameter,step,allowance,shankDiameter:diameter,flute:20,reach:30,depth:2,
  feed:1000,plunge:333,rpm:12000,safe:10,resolution:.3,meshTolerance:.1,meshMode:'adaptive',direction:'x',areaMode:'stock',
  marginX:0,marginY:0,top:0,bottomMargin:0,originRef:'stock',originZ:'stock-top',originPoint:0,originAxis:'x+',
  limitTopRef:'stock-top',limitBottomRef:'stock-top',limitBottomOffset:-5};
 if(name==='ridge'){
  return {...ridge(),p:{...p,operation:'rough',tool:b?'ball':'flat',limitBottomOffset:-4,direction:b?'y':'x'}};
 }
 Object.assign(p,{adaptiveLoad:step,adaptiveHelixDiameter:2,adaptiveRampAngle:3,adaptiveFineStep:0});
 if(name==='terrace')return {...terrace(),p};
 if(name!=='deep')throw Error('Unknown roughing part');
 Object.assign(p,{adaptiveEngagement:true,adaptiveStrategy:b?'trochoidal':'auto',adaptiveMotion:'hybrid',
  contourOrder:'cavity',limitBottomOffset:-6.5,depth:3});
 return {model:plate(),p,regions:[5,47].map(x=>region(rectangle(x,5,x+20,25),-6.5))};
}

export async function roughingReference(id){
 if(!roughingIds.includes(id))throw Error('Unknown roughing case '+id);
 const [name,variant]=id.split('-');
 const {model,p,context={},...drawing}=await part(name,variant==='b');
 return structuredClone({model,p,context,drawing});
}
