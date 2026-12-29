// @ts-check
import {boundaries} from './silhouette.mjs';
import {pitch,wallExtrema} from './geometry.mjs';

// Probe from the nominal boundary into the required region. Sample both
// sides of each polygon corner. Include the fan of normals at island vertices.
function probes(model,p){
 const rays=[];
 function sample(length,point){
  const n=Math.ceil(length/(pitch/4));
  for(let i=0;i<=n;i++)rays.push(point(i/n));
 }
 if(p.cadPocket){
  for(const sign of [-1,1]){
   sample(32,t=>[24+32*t,25+sign*12,0,-sign]);
   sample(12,t=>[40+sign*22,19+12*t,-sign,0]);
   for(const y of [-1,1]){
    sample(3*Math.PI,t=>{
     const dx=sign*Math.cos(t*Math.PI/2),dy=y*Math.sin(t*Math.PI/2);
     return [40+16*sign+6*dx,25+6*y+6*dy,-dx,-dy];
    });
   }
  }
 }else{
  const edges=boundaries(model);
  for(const {x,y,dx,dy,length,outer} of edges){
   sample(length,t=>[x+dx*t*length,y+dy*t*length,-dy,dx]);
   if(outer)continue;
   const prev=edges.find(e=>Math.hypot(e.x+e.dx*e.length-x,e.y+e.dy*e.length-y)<1e-8);
   const theta=Math.atan2(prev.dx,-prev.dy);
   const angle=Math.atan2(prev.dx*dy-prev.dy*dx,prev.dx*dx+prev.dy*dy);
   sample(Math.abs(angle)*p.diameter/2,t=>[x,y,Math.cos(theta+t*angle),Math.sin(theta+t*angle)]);
  }
 }
 return rays;
}

export function wallProfile(model,p,floor,noise,rays){
 const r=p.diameter/2,bin=x=>Math.floor(x/r),key=(i,j)=>i+j*256;
 const bins=new Map();
 function include(m,height){
  if(Math.min(m.a[2],m.b[2])>floor+noise)return;
  const pts=wallExtrema(m),xs=pts.map(pt=>pt[0]),ys=pts.map(pt=>pt[1]);
  const right=bin(Math.max(...xs)+2*r),top=bin(Math.max(...ys)+2*r);
  for(let j=bin(Math.min(...ys)-2*r);j<=top;j++){
   for(let i=bin(Math.min(...xs)-2*r);i<=right;i++){
    const k=key(i,j);
    if(!bins.has(k))bins.set(k,[]);
    bins.get(k).push(height);
   }
  }
 }
 function finish(){
  return (rays??probes(model,p)).map(([x,y,dx,dy])=>{
   const nearby=bins.get(key(bin(x),bin(y)))??[];
   // Find the first swept surface on the normal within one cutter radius.
   let width=r;
   for(const z of nearby){
    if(z(x+dx*width,y+dy*width)>floor+noise)continue;
    let lo=0,hi=width;
    while(hi-lo>.00001){
     const mid=(lo+hi)/2;
     if(z(x+dx*mid,y+dy*mid)<=floor+noise)hi=mid;
     else lo=mid;
    }
    width=hi;
   }
   return [x,y,width];
  });
 }
 return {include,finish};
}

// A detached patch behind a clear gap is a floor defect, even within a radius of a wall.
export function filmRegion(profile,r){
 const bins=new Map(),key=(x,y)=>Math.floor(x/r)+256*Math.floor(y/r);
 for(const probe of profile){
  const k=key(probe[0],probe[1]);
  if(!bins.has(k))bins.set(k,[]);
  bins.get(k).push(probe);
 }
 return (x,y,d)=>{
  if(d<0||d>r)return false;
  const center=key(x,y),near=(d+pitch/4)**2;
  for(let j=-1;j<=1;j++)for(let i=-1;i<=1;i++){
   for(const [u,v,width] of bins.get(center+i+j*256)??[]){
    if(d<=width+pitch/4&&(x-u)**2+(y-v)**2<=near)return true;
   }
  }
  return false;
 };
}
