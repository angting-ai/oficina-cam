// @ts-check
import {at,epsilon,pitch,target} from './geometry.mjs';
import {outline} from './outlines.mjs';
import {wallProfile} from './wall-profile.mjs';

// Rasterize disks centred on the eroded outline by scanline differences.
// Interior points already admissible as tool axes need no disk test.
function boundaryDisks(stock,rays,r){
 const {nx,ny,x0,y0}=stock;
 const changes=new Int32Array((nx+1)*ny);
 for(const [x,y,dx,dy] of rays){
  const u=x+dx*r,v=y+dy*r;
  const first=Math.max(0,Math.ceil((v-r-y0)/pitch));
  const last=Math.min(ny-1,Math.floor((v+r-y0)/pitch));
  for(let j=first;j<=last;j++){
   const h=Math.sqrt(Math.max(0,r*r-(y0+j*pitch-v)**2));
   const i=Math.max(0,Math.ceil((u-h-x0)/pitch)),end=Math.min(nx,Math.floor((u+h-x0)/pitch)+1);
   if(i>=end)continue;
   changes[j*(nx+1)+i]++;
   changes[j*(nx+1)+end]--;
  }
 }
 for(let j=0;j<ny;j++){
  const start=j*(nx+1);
  for(let i=1;i<nx;i++)changes[start+i]+=changes[start+i-1];
 }
 return (i,j)=>changes[j*(nx+1)+i]>0;
}

// Default schedule for geometry-only checks and reporting bands on a continuous surface.
export function planesFor(p,bottom){
 if(!(p.depth>0))throw Error('Missing positive layer depth');
 const guard=p.operation==='adaptive3d'?.002:0;
 const goal=bottom+p.allowance+guard;
 const planes=[];
 for(let z=p.top;z>goal+epsilon;){
  z=Math.max(z-p.depth,goal);
  planes.push(+z.toFixed(6));
 }
 return planes;
}

// Only level cutting strokes define planes. A helix, a plunge or a rapid cannot fill a gap.
export function layerPlan(p,goal,moves){
 const cuts=new Set();
 for(const m of moves){
  if(!m.rapid&&m.run&&m.a[2]===m.b[2]&&m.b[2]<p.top)cuts.add(m.b[2]);
 }
 const planes=[...cuts].sort((a,b)=>b-a);
 let previous=p.top,missing=0,location;
 for(const z of planes){
  const skipped=Math.ceil((previous-z-epsilon)/p.depth)-1;
  if(skipped>0){
   missing+=skipped;
   location??=previous-p.depth;
  }
  previous=z;
 }
 if(previous>goal+epsilon){
  missing+=Math.ceil((previous-goal-epsilon)/p.depth);
  location??=goal;
 }
 return {planes,missing,location,goal};
}

function pockets(stock,model,p,regions,moves){
 const {nx,ny,x0,y0}=stock,r=p.diameter/2,s=p.allowance;
 const floor=Math.min(...regions.map(q=>q.z));
 const nominalPlanes=planesFor(p,floor),goal=nominalPlanes.at(-1);
 const plan=moves?layerPlan(p,goal,moves):null;
 const planes=plan?.planes.length?plan.planes:nominalPlanes;
 // The drawing fixes the bottom even for an empty or truncated path. On a shelf
 // use the deepest legal plane of a complete plan, never force its nominal phase.
 const levels=plan&&!plan.missing?planes:nominalPlanes;
 const parts=regions.map(outline).sort((a,b)=>b.z-a.z);
 const required=new Float64Array(nx*ny);
 const reachable=new Float64Array(nx*ny).fill(p.top);
 const nominal=reachable.slice(),owner=new Int16Array(nx*ny).fill(-1);
 const sections=parts.map((part,index)=>{
  const level=part.z===floor?goal:levels.filter(z=>z>=part.z+s-epsilon).at(-1);
  const rays=part.rays(r,s),covered=boundaryDisks(stock,rays,r);
  for(let j=0;j<ny;j++)for(let i=0;i<nx;i++){
   const k=j*nx+i,d=part.gap(x0+i*pitch,y0+j*pitch);
   if(d>=0)required[k]=part.z;
   if(d<s-epsilon)continue;
   nominal[k]=part.z+s;
   if(level==null||d<r+s&&!covered(i,j))continue;
   if(level>=reachable[k])continue;
   reachable[k]=level;
   owner[k]=index;
  }
  const profile=level==null?null:wallProfile(model,p,level,.0005,rays);
  return {...part,profile,level,rays};
 });
 function inspect(m,height,peak){
  const low=Math.min(m.a[2],m.b[2]);
  for(const section of sections)if(!m.rapid)section.profile?.include(m,height);
  // A deeper nested outline becomes a physical wall only below its shelf.
  const tops=[p.top,...new Set(parts.map(q=>q.z))];
  for(const top of tops){
   const active=parts.filter(q=>q.z<top);
   if(!active.length||low>=top+s)continue;
   const best=(threshold)=>{
    const t=(threshold-m.a[2])/(m.b[2]-m.a[2]);
    const start=m.a[2]>threshold?t:0,end=m.b[2]>threshold?t:1;
    let hit=null;
    for(const q of active){
     const h=q.closest(m,start,end);
     if(!hit||h.d>hit.d)hit=h;
    }
    return hit;
   };
   if(low<top){
    const {d,point}=best(top);
    peak('wall',r-d,point);
   }
   const {d,point}=best(top+s);
   peak('allowanceLoss',Math.min(s+r-d,top+s-low),point);
  }
 }
 function finish(){
  const profile=[];
  for(const part of sections){
   const rows=part.profile?.finish()??part.rays.map(([x,y])=>[x,y,0]);
   part.rows=rows;
   for(const row of rows)profile.push([...row,part.level]);
  }
  return profile;
 }
 function film(k,x,y){
  const q=sections[owner[k]];
  let nearest=r*r,width=null;
  // Distances are to the reachable offset, including its corner arcs,
  // not to the original sharp intersection behind the cutter.
  for(const [u,v,depth] of q.rows){
   const d=(x-u)**2+(y-v)**2;
   if(d>=nearest)continue;
   nearest=d;
   width=Math.sqrt(d)<=depth+pitch/4?Math.min(depth,Math.sqrt(d)):null;
  }
  return width;
 }
 return {floor,planes,plan,required,reachable,nominal,inspect,finish,film};
}

// For a surface extruded along Y, the limiting point is in the XZ section.
// The maximum on each linear facet is an endpoint or a ball tangency.
export function sectionHeight(section,r,ball){
 return x=>{
  let high=-Infinity;
  for(let i=1;i<section.length;i++){
   const [u,z]=section[i-1],[v,h]=section[i];
   if(u>x+r||v<x-r)continue;
   const slope=(h-z)/(v-u);
   const t=ball?slope/Math.hypot(1,slope):Math.sign(slope);
   const a=Math.min(v,Math.max(u,x+r*t));
   const rise=ball?r-Math.sqrt(Math.max(0,r*r-(a-x)**2)):0;
   high=Math.max(high,z+slope*(a-u)-rise);
  }
  return high;
 };
}

function surface(stock,model,p,section){
 const required=target(stock,model,p),r=p.diameter/2,ball=p.tool==='ball';
 const axis=sectionHeight(section,r,ball),nominal=required.map(h=>Math.min(p.top,h+p.allowance));
 const reachable=nominal.slice(),floor=-model.size[2];
 const {nx,ny,x0}=stock;
 for(let i=0;i<nx;i++){
  const x=x0+i*pitch;
  let h=p.top;
  for(let n=-100*r;n<=100*r;n++){
   const u=Math.max(0,Math.min(model.size[0],x+n/100));
   const rise=ball?r-Math.sqrt(Math.max(0,r*r-(u-x)**2)):0;
   h=Math.min(h,axis(u)+p.allowance+rise);
  }
  for(let j=0;j<ny;j++)reachable[j*nx+i]=Math.max(h,nominal[j*nx+i]);
 }
 function inspect(m,height,peak){
  function check(point){
   const [x,,z]=point;
   if(z>=p.top)return;
   const delta=axis(x)-z;
   peak('allowanceLoss',delta+p.allowance,point);
   if(!ball)peak('gouge',delta,point);
  }
  check(m.a);
  check(m.b);
  if(m.center){
   if(!ball)throw Error('Flat surface following arc not supported');
   return;
  }
  // Piecewise linear envelope changes branch at an endpoint of a translated facet.
  if(!ball)for(const [x] of section)for(const dx of [-r,r]){
   const t=(x+dx-m.a[0])/(m.b[0]-m.a[0]);
   if(t>0&&t<1)check(at(m,t));
  }
 }
 return {floor,required,nominal,reachable,inspect,planes:planesFor(p,floor)};
}

export function reachableStock(stock,{model,p,drawing},moves){
 return drawing.section?surface(stock,model,p,drawing.section):pockets(stock,model,p,drawing.regions,moves);
}
