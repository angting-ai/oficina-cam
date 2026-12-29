// @ts-check
import {referenceBlocks} from '../../tests/helpers/nc-test-parser.mjs';
import {at,epsilon} from './geometry.mjs';

function frame(p){
 const custom=p.originRef==='custom';
 const offset=custom?[p.originX,p.originY,p.originZValue]:[-p.marginX,-p.marginY,p.top];
 return xyz=>xyz.map((v,i)=>offset[i]+(custom&&i<2?-v:v));
}

const equal=(a,b)=>a.every((v,i)=>Math.abs(v-b[i])<epsilon);

export function* readMotion(nc,parameters,stream){
 const transform=frame(parameters[0]);
 let started=false;
 for(const m of referenceBlocks(nc)){
  if(!parameters[m.operation])throw Error('Unexpected operation '+m.operation);
  if(Array.isArray(m.start)){
   if(transform(m.start)[2]<parameters[0].top)throw Error('Unsafe initial approach');
   started=true;
   continue;
  }
  if(m.dwell!==undefined){
   yield m;
   continue;
  }
  if(!started)throw Error('Missing NC start');
  m.a=transform(m.a);
  m.b=transform(m.b);
  if(m.center){
   m.center=transform(m.center);
   m.start=Math.atan2(m.a[1]-m.center[1],m.a[0]-m.center[0]);
  }
  if(stream){
   const step=m.center?2*Math.acos(Math.max(-1,1-.001/m.radius)):0;
   const n=m.center?Math.max(2,Math.ceil(m.sweep/Math.max(step,1e-6))):1;
   let a=m.a;
   for(let i=1;i<=n;i++){
    const s=stream.next().value,b=i===n?m.b:at(m,i/n);
    if(!s?.a||!equal(a,s.a)||!equal(b,s.b)||s.feed!==m.feed||(s.kind==='rapid')!==m.rapid||
      (s.operationIndex??0)!==m.operation||!!m.center!==!!s.arc)throw Error('NC / motion mismatch line '+m.line);
    m.link=!!(s.link||s.microLift||stream.links?.has(s.pathIndex+','+s.pointIndex));
    a=b;
   }
  }
  yield m;
 }
 if(stream&&!stream.next().done)throw Error('Truncated NC');
}
