// @ts-check
import {at,epsilon,sweep} from './geometry.mjs';
import {arcDistance} from '../../tests/helpers/flat-sweep.mjs';

const bins=360;
const radians=Math.PI/bins;
const spacing=.02;
const weights=Float64Array.from({length:bins},(_,i)=>Math.cos(i*radians)-Math.cos((i+1)*radians));

// A tile only accelerates exact point queries. A whole tile is clear only if
// the circumscribed disk fits in one prior sweep on this plane.
export function plane(w,h,r){
 const nx=Math.ceil(4*w),ny=Math.ceil(4*h);
 const clear=new Uint8Array(nx*ny),fringe=new Array(nx*ny);
 const half=Math.SQRT2/8;
 function add(m){
  const [x,y]=m.a,dx=m.b[0]-x,dy=m.b[1]-y;
  const inv=1/(dx*dx+dy*dy||1);
  function d2(u,v){
   if(m.center)return arcDistance(m,u,v)**2;
   const a=u-x,b=v-y,t=Math.min(1,Math.max(0,(a*dx+b*dy)*inv));
   return (a-t*dx)**2+(b-t*dy)**2;
  }
  const pad=r+half+(m.center?m.radius*(1-Math.cos(m.sweep/2))+.00001:0);
  const i0=Math.max(0,Math.floor((Math.min(x,m.b[0])-pad)*4));
  const i1=Math.min(nx-1,Math.floor((Math.max(x,m.b[0])+pad)*4));
  const j0=Math.max(0,Math.floor((Math.min(y,m.b[1])-pad)*4));
  const j1=Math.min(ny-1,Math.floor((Math.max(y,m.b[1])+pad)*4));
  for(let j=j0;j<=j1;j++)for(let i=i0;i<=i1;i++){
   const k=j*nx+i;
   if(clear[k])continue;
   const q=d2((i+.5)/4,(j+.5)/4);
   if(q<=(r-half)**2){
    clear[k]=1;
    fringe[k]=null;
   }else if(q<=(r+half)**2)(fringe[k]??=[]).push(d2);
  }
 }
 function solid(x,y){
  if(x<0||y<0||x>=w||y>=h)return false;
  const k=Math.floor(x*4)+nx*Math.floor(y*4);
  if(clear[k])return false;
  const list=fringe[k];
  for(let i=(list?.length??0)-1;i>=0;i--)if(list[i](x,y)<=r*r+1e-12)return false;
  return true;
 }
 return {solid,add};
}

// Probe the leading half of the cutter. Sum only occupied angular intervals,
// including disjoint ones. Direction follows the tangent of a native arc.
export function probe(m,r,solid,visit){
 const n=Math.ceil(m.run/spacing);
 const ux=new Float64Array(bins),uy=new Float64Array(bins);
 function rotate(theta){
  for(let i=0;i<bins;i++){
   const a=theta+(i+.5-bins/2)*radians;
   ux[i]=r*Math.cos(a);
   uy[i]=r*Math.sin(a);
  }
 }
 if(!m.center)rotate(Math.atan2(m.b[1]-m.a[1],m.b[0]-m.a[0]));
 for(let j=-1;j<=n;j++){
  const t=j<0?Math.min(.001,.0001/m.run):j===n?1:(j+.5)/n;
  const point=at(m,t);
  if(m.center)rotate(m.start+m.sign*(t*m.sweep+Math.PI/2));
  let count=0,width=0;
  for(let i=0;i<bins;i++){
   const x=point[0]+ux[i],y=point[1]+uy[i];
   if(!solid(x,y,point[2]))continue;
   // An arc tighter than the tool can revisit its own earlier footprint.
   if(m.center&&m.radius<r&&arcDistance({...m,sweep:m.sweep*t,b:point},x,y)<r-1e-9)continue;
   count++;
   width+=weights[i]*r;
  }
  visit(point,count/2,width,j<0||j===n?0:m.run/n);
 }
}

export function engagement(model,p,peak,metrics){
 const r=p.diameter/2,load=p.adaptiveLoad??p.step;
 const controlled=p.operation==='adaptive2d'||p.adaptiveEngagement;
 const projected=!!(p.adaptiveEngagement||p.adaptive2dStrategy);
 const target=Math.acos(1-load/r)*180/Math.PI;
 const history=[],planes=new Map(),widths=[],angles=[];
 Object.assign(metrics,{fullWidth:0,contactMax:0,radialMax:0,entryFullWidth:0,engaged:0});
 if(controlled)Object.assign(metrics,{above:0,overload:0});
 function record(stock,m,z){
  const a=m.a[2],b=m.b[2];
  if(Math.min(a,b)>z)return;
  if(Math.max(a,b)<=z)return stock.add(m);
  const t=(z-a)/(b-a);
  const part=a>b?{...m,a:at(m,t)}:{...m,b:at(m,t)};
  if(m.center){
   part.start=m.start+(a>b?t*m.sign*m.sweep:0);
   part.sweep=m.sweep*(a>b?1-t:t);
   if(!part.sweep)delete part.center;
  }
  stock.add(part);
 }
 // Test descending moves at the instantaneous tip height. Earlier, higher
 // portions of the descent cannot touch that plane. Preselect sweeps once per chord.
 function descent(m){
  const candidates=[];
  for(const prior of history){
   if(Math.min(prior.a[2],prior.b[2])>=m.a[2])continue;
   const pad=2*r+(m.center?2*m.radius:0)+(prior.center?2*prior.radius:0);
   if([0,1].some(i=>Math.max(prior.a[i],prior.b[i])+pad<Math.min(m.a[i],m.b[i])||
    Math.min(prior.a[i],prior.b[i])-pad>Math.max(m.a[i],m.b[i])))continue;
   candidates.push(sweep(prior,p,r));
  }
  const solid=(x,y,z)=>x>=0&&y>=0&&x<model.size[0]&&y<model.size[1]&&z<p.top&&!candidates.some(f=>f(x,y)<=z+epsilon);
  probe(m,r,solid,(_,angle,width,length)=>{
   if(angle===180)metrics.entryFullWidth+=length;
  });
 }
 // Only credit the closing turn when it retraces the descending XY chords.
 const trace=new Set();
 const key=m=>[m.a[0],m.a[1],m.b[0],m.b[1],m.center,m.sign].join(',');
 let landing=null;
 function inspect(m){
  if(m.rapid){
   landing=null;
   trace.clear();
   return;
  }
  const z=m.b[2];
  if(m.run&&m.a[2]===z){
   let stock=planes.get(z);
   if(!stock){
    stock=plane(model.size[0],model.size[1],r);
    for(const prior of history)record(stock,prior,z);
    planes.set(z,stock);
   }
   const opening=landing&&trace.has(key(m));
   if(!opening||Math.hypot(m.b[0]-landing[0],m.b[1]-landing[1])<epsilon){
    landing=null;
    trace.clear();
   }
   probe(m,r,stock.solid,(point,angle,width,length)=>{
    if(!angle)return;
    if(opening){
     if(angle===180)metrics.entryFullWidth+=length;
     return;
    }
    peak('contactMax',angle,point);
    peak('radialMax',width,point);
    if(length){
     widths.push([width,length]);
     angles.push([angle,length]);
     metrics.engaged+=length;
     if(angle===180)metrics.fullWidth+=length;
    }
    if(!controlled)return;
    if(angle>target||projected&&width>load)metrics.above+=length;
    if(angle>target+.5||projected&&width>load+r*radians){
     if(!metrics.overload)peak('overload',length,point);
     else metrics.overload+=length;
    }
   });
  }else if(m.run&&m.a[2]>z){
   descent(m);
   trace.add(key(m));
   landing=m.b;
  }else{
   trace.clear();
   landing=null;
  }
  history.push(m);
  for(const [level,stock] of planes)record(stock,m,level);
 }
 return {inspect,widths,angles};
}
