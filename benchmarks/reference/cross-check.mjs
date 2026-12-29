// @ts-check
import assert from 'node:assert/strict';
import {motionPlan} from '../../src/simulation/simulation.js';
import {referenceCase,calculateReference,postReference} from '../../tests/helpers/cam-reference.mjs';
import {replay15} from '../../tests/helpers/adaptive15-replay.mjs';
import {replay42} from '../../tests/helpers/adaptive42.mjs';
import {replayRoughing14} from '../../tests/helpers/roughing14-replay.mjs';
import {readMotion} from './motion.mjs';
import {measure} from './measure.mjs';
import {plane} from './engagement.mjs';
import {outline} from './outlines.mjs';

// Evaluate the very same NC on the independent replay's lattice. The #14
// denominator includes sharp corners, #15 rounds them and #42 dilates cuts.
function residual(input,nc,z,step,radius,inside){
 const {model,p}=input;
 const [w,h]=model.size;
 const stock=plane(w,h,radius);
 for(const m of readMotion(nc,[p])){
  if(!m.a||m.rapid||m.b[2]>z)continue;
  if(m.b[2]<z)break;
  if(m.a[2]<=z)stock.add(m);
  else if(m.b[2]===z)stock.add({...m,a:m.b});
 }
 let count=0;
 for(let j=0;j<h/step;j++)for(let i=0;i<w/step;i++){
  const x=(i+.5)*step,y=(j+.5)*step;
  if(inside(x,y)&&stock.solid(x,y))count++;
 }
 return count*step**2;
}
const near=(x,y)=>assert.ok(Math.abs(x-y)<1e-7,x+' vs '+y);

for(const id of ['step-a','slot-a','round-a']){
 const input=await referenceCase(id);
 const {p,context,drawing}=input;
 const result=calculateReference(structuredClone(input)),nc=postReference(result);
 const [op]=measure(id,input,nc,{height:p.meshTolerance});
 const fixture={...input,pockets:drawing.regions,options:{...context,fixtures:[],postProcessor:'mach3'}};
 const r=p.diameter/2;
 const {gap}=outline(drawing.regions[0]);
 if(id==='step-a'){
  const replay=replayRoughing14(fixture,result);
  const total=op.metrics.volume+op.metrics.unreachable;
  const [lo,hi]=replay.residualBoundsMM3;
  assert.ok(total>=lo&&total<=hi);
  const raw=residual(input,nc,-4.5,.05,r,(x,y)=>gap(x,y)>=p.allowance-1e-9);
  near(raw,replay.residualMM2);
  near(op.metrics.rapidContact,replay.rapidRemovalMM3);
  console.log(id,{raw,total,volume:replay.residualMM3,lo,hi,axial:op.metrics.axialMax,fine:replay.maxLocalBiteMM});
  continue;
 }
 const slot=id==='slot-a';
 const other=slot?replay15(fixture,result,nc,motionPlan(result,context.machine)):replay42(result,nc,5);
 const peak=slot?other.clearing.peakDeg:Math.max(...other.peaks);
 assert.ok(Math.abs(op.metrics.contactMax-peak)<=.5);
 const left=[];
 for(const [i,{z}] of op.layers.entries()){
  const inside=(x,y)=>{
   const u=slot?Math.min(x-85,125-x):Math.min(x,40-x);
   const v=slot?Math.min(y-76.5,85.5-y):Math.min(y,30-y);
   const c=slot?r+p.allowance:5;
   return Math.hypot(Math.max(0,c-u),Math.max(0,c-v))<=c-p.allowance;
  };
  const area=residual(input,nc,z,slot?.05:.025,slot?r:r+p.meshTolerance,inside);
  near(area,slot?other.levels[i].residualMM2:other.beyond[i]);
  left.push(area);
 }
 console.log(id,{peak,observed:op.metrics.contactMax,left,area:op.metrics.area,over:op.metrics.overload});
}

// Independent fine lattice for the two-layer #14 rectangles. Each boss has
// room for a cutter on every side. Only the four outside corners lose area
// to the tool radius once the allowance is removed from the domain.
function auditWalls(input,nc,spacing){
 const {model,p,drawing}=input;
 const [region]=drawing.regions;
 const [w,h]=model.size,r=p.diameter/2,s=p.allowance;
 const upper=plane(w,h,r),bottom=plane(w,h,r);
 const z=region.z+s;
 for(const m of readMotion(nc,[p])){
  if(!m.a||m.rapid||m.b[2]>=p.top)continue;
  assert.ok(m.b[2]===z||m.b[2]===p.top-p.depth);
  assert.ok(!m.run||m.a[2]===m.b[2]);
  (m.b[2]===z?bottom:upper).add(m.run?m:{...m,a:m.b});
 }
 const [a,,b]=region.outer;
 const x0=a.x+s,x1=b.x-s,y0=a.y+s,y1=b.y-s;
 const gaps=region.islands.map(shape=>{
  if(!Array.isArray(shape))return (x,y)=>Math.hypot(x-shape.x,y-shape.y)-shape.r;
  const [lo,,hi]=shape;
  return (x,y)=>Math.hypot(Math.max(0,lo.x-x,x-hi.x),Math.max(0,lo.y-y,y-hi.y));
 });
 let total=0,corner=0,left=0,over=0,fringe=0;
 for(let j=0;j<Math.round((y1-y0)/spacing);j++){
  const y=y0+(j+.5)*spacing;
  for(let i=0;i<Math.round((x1-x0)/spacing);i++){
   const x=x0+(i+.5)*spacing;
   let d=Math.min(x-x0,x1-x,y-y0,y1-y);
   for(const gap of gaps)d=Math.min(d,gap(x,y)-s);
   if(d<0)continue;
   total++;
   const dx=Math.max(0,r-Math.min(x-x0,x1-x)),dy=Math.max(0,r-Math.min(y-y0,y1-y));
   if(dx*dx+dy*dy>r*r)corner++;
   else if(bottom.solid(x,y))left++;
   else if(upper.solid(x,y)){
    over++;
    fringe=Math.max(fringe,d);
   }
  }
 }
 const area=n=>n*spacing**2;
 return {spacing,nominal:area(total),corner:area(corner),reachable:area(total-corner),left:area(left),
  share:100*left/(total-corner),overArea:area(over),fringe};
}

if(process.argv.includes('--walls'))for(const id of ['islands-b','step-b','islands-a','step-a']){
 const input=await referenceCase(id);
 const result=calculateReference(structuredClone(input));
 const nc=postReference(result);
 console.log(id,result.contours.coverage);
 for(const spacing of [.01,.005])console.log(id,auditWalls(input,nc,spacing));
}
