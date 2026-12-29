// @ts-check
import {at,epsilon} from './geometry.mjs';

// The two convex loops of the ring have opposite winding. Cancel interior edges.
export function boundaries(model){
 const edges=new Map();
 for(const row of model.triangles){
  if(row[2]||row[5]||row[8])continue;
  for(let i=0;i<9;i+=3){
   const j=(i+3)%9,a=[row[i],row[i+1]],b=[row[j],row[j+1]];
   if(!edges.delete(b+'>'+a))edges.set(a+'>'+b,[a,b]);
  }
 }
 // Follow oriented mesh edges to determine winding without a centre or a convexity test.
 const next=new Map([...edges.values()].map(([a,b])=>[String(a),b]));
 const winding=new Map();
 for(const [a] of edges.values()){
  if(winding.has(String(a)))continue;
  const loop=new Set();
  let point=a,area=0;
  while(!loop.has(String(point))){
   loop.add(String(point));
   const b=next.get(String(point));
   if(!b)throw Error('Open reference silhouette');
   area+=point[0]*b[1]-point[1]*b[0];
   point=b;
  }
  if(String(point)!==String(a)||!area)throw Error('Invalid reference silhouette');
  for(const key of loop)winding.set(key,area>0);
 }
 const result=[];
 for(const [[x,y],[u,v]] of edges.values()){
  const length=Math.hypot(u-x,v-y),dx=(u-x)/length,dy=(v-y)/length;
  const outer=winding.get(String([x,y]));
  result.push({x,y,dx,dy,length,outer});
 }
 if(!result.length)throw Error('Missing 2D silhouette');
 return result;
}

export function normalDistance(model){
 const edges=boundaries(model);
 return (x,y)=>{
  let best=Infinity;
  for(const e of edges){
   const u=x-e.x,v=y-e.y;
   const t=Math.max(0,Math.min(e.length,u*e.dx+v*e.dy));
   best=Math.min(best,(u-t*e.dx)**2+(v-t*e.dy)**2);
  }
  return Math.sqrt(best);
 };
}

export function silhouette(model,r){
 const edges=boundaries(model);
 return m=>{
  let excess=epsilon,point=null,insideA=true,insideB=true;
  const tau=2*Math.PI;
  function candidate(value,pt){
   if(value<=excess)return;
   excess=value;
   point=pt;
  }
  for(const e of edges){
   const {x,y,dx,dy,length,outer}=e;
   function inspect(pt){
    const u=pt[0]-x,v=pt[1]-y,d=dx*v-dy*u;
    if(outer)candidate(r-d,pt);
    else{
     const t=dx*u+dy*v,over=Math.max(0,-t,t-length);
     if(Math.abs(d)<r&&over<r)candidate(r-Math.sqrt(d*d+over*over),pt);
    }
    return d;
   }
   const a=inspect(m.a),b=inspect(m.b);
   if(!outer){
    if(a>0)insideA=false;
    if(b>0)insideB=false;
   }
   if(m.center){
    // The minimum occurs on an edge normal, on a ray to a vertex,
    // at a crossing of the line supporting an edge, or at a move endpoint.
    const [cx,cy]=m.center;
    function angle(theta){
     const delta=(m.sign*(theta-m.start)%tau+tau)%tau;
     if(delta<=m.sweep)inspect(at(m,delta/m.sweep));
    }
    const normal=Math.atan2(-dx,dy);
    angle(normal);
    if(outer)continue;
    angle(normal+Math.PI);
    angle(Math.atan2(y-cy,x-cx));
    const d=(dx*(cy-y)-dy*(cx-x))/m.radius;
    if(Math.abs(d)<=1){
     angle(normal+Math.acos(d));
     angle(normal-Math.acos(d));
    }
   }else if(!outer&&m.run){
    if(a*b<0)inspect(at(m,a/(a-b)));
    const t=((x-m.a[0])*(m.b[0]-m.a[0])+(y-m.a[1])*(m.b[1]-m.a[1]))/m.run**2;
    if(t>0&&t<1)inspect(at(m,t));
   }
  }
  if(insideA||insideB)candidate(r,insideA?m.a:m.b);
  return point?{point,excess}:null;
 };
}
