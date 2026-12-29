// @ts-check
import {at,epsilon} from './geometry.mjs';
import {arcDistance} from '../../tests/helpers/flat-sweep.mjs';
// Contact between a moving sphere and the input mesh, independent of stock sampling.
// Over a triangle the nearest point is either on its plane, an edge or a vertex.
const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
const sub=(a,b)=>[a[0]-b[0],a[1]-b[1],a[2]-b[2]];
const add=(a,b,t)=>[a[0]+t*b[0],a[1]+t*b[1],a[2]+t*b[2]];
const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const unit=v=>v.map(x=>x/Math.sqrt(dot(v,v)));
const clamp=t=>Math.max(0,Math.min(1,t));

function triangle(row){
 const vertices=[row.slice(0,3),row.slice(3,6),row.slice(6)];
 const [a,b,c]=vertices;
 const normal=unit(cross(sub(b,a),sub(c,a)));
 const edges=vertices.map((start,i)=>{
  const d=sub(vertices[(i+1)%3],start);
  return {start,d,inward:cross(normal,d)};
 });
 return {a,normal,edges,seen:0};
}

function closest(tri,a,v,contact){
 const {normal:n,edges}=tri;
 const h=dot(n,sub(a,tri.a)),slope=dot(n,v);
 const t=slope?clamp(-h/slope):0;
 if(Math.abs(h+t*slope)>=contact.distance)return;
 function check(center,point){
  const delta=sub(center,point),q=dot(delta,delta);
  if(q<contact.distance**2){
   contact.distance=Math.sqrt(q);
   contact.point=point;
  }
 }
 let lo=0,hi=1;
 for(const {start,d,inward} of edges){
  const rel=sub(a,start),side=dot(rel,inward),rate=dot(v,inward);
  if(rate>0)lo=Math.max(lo,-side/rate);
  else if(rate<0)hi=Math.min(hi,-side/rate);
  else if(side<0)hi=-1;
  // Endpoints of either segment and the common perpendicular.
  const vv=dot(v,v),dd=dot(d,d),vd=dot(v,d),rv=dot(rel,v),rd=dot(rel,d);
  check(add(a,v,clamp(-rv/vv)),start);
  check(a,add(start,d,clamp(rd/dd)));
  check(add(a,v,1),add(start,d,clamp((rd+vd)/dd)));
  const det=vv*dd-vd*vd;
  if(det<=0)continue;
  const u=(rd*vd-rv*dd)/det,w=(rd*vv-rv*vd)/det;
  if(u>0&&u<1&&w>0&&w<1)check(add(a,v,u),add(start,d,w));
 }
 if(lo<=hi){
  const u=Math.min(hi,Math.max(lo,t)),center=add(a,v,u);
  check(center,add(center,n,-h-u*slope));
 }
}

export function ballContact(model,r){
 const bins=new Map(),bin=x=>Math.floor(x/3);
 const key=(i,j)=>i+128*j;
 for(const row of model.triangles){
  const tri=triangle(row);
  const x=[row[0],row[3],row[6]],y=[row[1],row[4],row[7]];
  for(let j=bin(Math.min(...y));j<=bin(Math.max(...y));j++){
   for(let i=bin(Math.min(...x));i<=bin(Math.max(...x));i++){
    const k=key(i,j);
    if(!bins.has(k))bins.set(k,[]);
    bins.get(k).push(tri);
   }
  }
 }
 let serial=0;
 function segment(a,b,reach){
  serial++;
  const center=[a[0],a[1],a[2]+r],v=sub(b,a);
  const contact={distance:reach,point:null};
  for(let j=bin(Math.min(a[1],b[1])-reach);j<=bin(Math.max(a[1],b[1])+reach);j++){
   for(let i=bin(Math.min(a[0],b[0])-reach);i<=bin(Math.max(a[0],b[0])+reach);i++){
    for(const tri of bins.get(key(i,j))??[]){
     if(tri.seen===serial)continue;
     tri.seen=serial;
     closest(tri,center,v,contact);
    }
   }
  }
  return contact;
 }
 return m=>{
  if(!m.center)return segment(m.a,m.b,r);
  if(m.a[2]!==m.b[2])throw Error('Unsupported ball helix, constant-Z G17 required');
  const best={distance:r,point:null};
  // Distance to the mesh is 1-Lipschitz. A chord can miss a contact by at most its sagitta.
  function visit(lo,hi,a,b){
   const mid=(lo+hi)/2,span=m.sweep*(hi-lo);
   if(span<=Math.PI){
    const sag=2*m.radius*Math.sin(span/4)**2;
    const hit=segment(a,b,best.distance+sag);
    if(!hit.point)return;
    const [x,y,z]=hit.point;
    const d=Math.hypot(arcDistance(m,x,y),z-m.a[2]-r);
    if(d<best.distance)Object.assign(best,{distance:d,point:hit.point});
    if(hit.distance-sag>=best.distance-epsilon/32)return;
   }
   const half=at(m,mid);
   visit(lo,mid,a,half);
   visit(mid,hi,half,b);
  }
  const end=at(m,1);
  visit(0,1,m.a,end);
  // IJ rounding may put the commanded endpoint just off the circle.
  const endpoint=segment(m.b,m.b,best.distance);
  return endpoint.point?endpoint:best;
 };
}
