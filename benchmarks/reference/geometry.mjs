// @ts-check
import {arcDistance,flatSweepAt} from '../../tests/helpers/flat-sweep.mjs';

export const pitch=.125;
export const epsilon=1e-7;
const tau=2*Math.PI;
const clamp=t=>Math.max(0,Math.min(1,t));

export function at(m,t){
 const {a,b,center:c}=m;
 const z=a[2]+t*(b[2]-a[2]);
 if(!c)return [a[0]+t*(b[0]-a[0]),a[1]+t*(b[1]-a[1]),z];
 const theta=m.start+t*m.sign*m.sweep;
 return [c[0]+m.radius*Math.cos(theta),c[1]+m.radius*Math.sin(theta),z];
}

// Latest/earliest intersection of the helical centreline with a vertical cylinder.
function flatArc(m,x,y,r){
 if(m.a[2]===m.b[2])return flatSweepAt(m,x,y,r);
 const down=m.a[2]>m.b[2],end=down?m.b:m.a;
 if((end[0]-x)**2+(end[1]-y)**2<=r*r)return end[2];
 const dx=x-m.center[0],dy=y-m.center[1],d=Math.hypot(dx,dy);
 if(!d||Math.abs(d-m.radius)>r)return Infinity;
 const angle=Math.acos(Math.max(-1,Math.min(1,(d*d+m.radius**2-r*r)/(2*d*m.radius))));
 const phase=m.sign*(Math.atan2(dy,dx)-m.start);
 const t=((phase+(down?angle:-angle))%tau+tau)%tau;
 return t<=m.sweep?at(m,t/m.sweep)[2]:Infinity;
}

export function sweep(m,p,r){
 const {a,b}=m;
 if(m.center){
  if(p.tool==='ball'){
   if(a[2]!==b[2])throw Error('Unsupported ball helix, constant-Z G17 required');
   return (x,y)=>{
    const d=arcDistance(m,x,y);
    return d>r?Infinity:a[2]+r-Math.sqrt(r*r-d*d);
   };
  }
  if(p.tool!=='flat')throw Error('Unsupported G17 tool');
  return (x,y)=>flatArc(m,x,y,r);
 }
 const dx=b[0]-a[0],dy=b[1]-a[1],dz=b[2]-a[2],length=m.run;
 if(!length){
  const slope=p.tool==='drill'?1/Math.tan(p.drillAngle*Math.PI/360):0;
  return (x,y)=>{
   const q=(x-a[0])**2+(y-a[1])**2;
   if(q>r*r)return Infinity;
   return Math.min(a[2],b[2])+(p.tool==='ball'?r-Math.sqrt(r*r-q):slope*Math.sqrt(q));
  };
 }
 if(p.tool==='drill')throw Error('Lateral drill cut unsupported');
 const ux=dx/length,uy=dy/length,slope=dz/length,sine=dz/m.length;
 const ball=p.tool==='ball';
 return (x,y)=>{
  const u=x-a[0],v=y-a[1],width=r*r-(u*uy-v*ux)**2;
  if(width<0)return Infinity;
  const s=u*ux+v*uy,h=Math.sqrt(width);
  if(s+h<0||s-h>length)return Infinity;
  if(!ball)return !dz?a[2]:a[2]+slope*(dz<0?Math.min(length,s+h):Math.max(0,s-h));
  // The section along travel is a circle. Its tangent has the slope of travel.
  const t=Math.max(0,Math.min(length,s-sine*h));
  return a[2]+slope*t+r-Math.sqrt(Math.max(0,width-(t-s)**2));
 };
}

export function grid(model,p,[ox,oy]=[0,0]){
 const [w,d]=model.size;
 const nx=Math.ceil((w+2*p.marginX)/pitch),ny=Math.ceil((d+2*p.marginY)/pitch);
 const x0=-p.marginX+pitch/2+ox,y0=-p.marginY+pitch/2+oy;
 const heights=new Float64Array(nx*ny).fill(p.top);
 return {nx,ny,x0,y0,heights};
}

// Rasterize input triangles directly, evaluating the plane at column centres.
export function target(stock,model,p){
 const {nx,ny,x0,y0,heights}=stock;
 const values=new Float64Array(nx*ny).fill(NaN);
 if(p.operation==='face')return values.fill(0);
 if(p.operation==='drill'||p.cadPocket){
  for(let j=0;j<ny;j++)for(let i=0;i<nx;i++){
   const x=x0+i*pitch,y=y0+j*pitch;
   if(p.cadPocket){
    if(wallDistance(x,y)<=6)values[j*nx+i]=-4;
   }else if(holeDistance(x,y)<=2.5)values[j*nx+i]=-10;
  }
  return values;
 }
 for(const [x,y,z,b,c,d,e,f,g] of model.triangles){
  const det=(b-x)*(f-y)-(e-x)*(c-y);
  if(Math.abs(det)<1e-12)continue;
  const i0=Math.max(0,Math.ceil((Math.min(x,b,e)-x0)/pitch));
  const i1=Math.min(nx-1,Math.floor((Math.max(x,b,e)-x0)/pitch));
  const j0=Math.max(0,Math.ceil((Math.min(y,c,f)-y0)/pitch));
  const j1=Math.min(ny-1,Math.floor((Math.max(y,c,f)-y0)/pitch));
  for(let j=j0;j<=j1;j++)for(let i=i0;i<=i1;i++){
   const u=x0+i*pitch-x,v=y0+j*pitch-y;
   const s=(u*(f-y)-v*(e-x))/det,t=(v*(b-x)-u*(c-y))/det;
   if(Math.min(s,t,1-s-t)<-1e-10)continue;
   const k=j*nx+i,h=z+s*(d-z)+t*(g-z);
   values[k]=Number.isNaN(values[k])?h:Math.max(values[k],h);
  }
 }
 if(p.operation==='parallel'){
  for(let k=0;k<values.length;k++)heights[k]=Number.isNaN(values[k])?0:Math.max(0,values[k]+p.allowance);
 }
 return values;
}

export function wallDistance(x,y){
 return Math.hypot(Math.max(0,Math.abs(x-40)-16),Math.max(0,Math.abs(y-25)-6));
}

export function holeDistance(x,y){
 return Math.hypot(Math.abs(x-40)-30,Math.abs(y-25)-15);
}

// On a rounded rectangle a line's maximum distance is at an endpoint.
// On a circle include the four axes and the normals from each corner.
export function wallExtrema(m){
 const points=[m.a,m.b];
 if(m.center){
  const angles=[0,Math.PI/2,Math.PI,-Math.PI/2];
  for(const x of [24,56])for(const y of [19,31])angles.push(Math.atan2(m.center[1]-y,m.center[0]-x));
  for(const theta of angles){
   const delta=(m.sign*(theta-m.start)+tau)%tau;
   if(delta<=m.sweep)points.push(at(m,delta/m.sweep));
  }
 }
 if((m.a[2]<0)!==(m.b[2]<0))points.push(at(m,clamp(m.a[2]/(m.a[2]-m.b[2]))));
 return points;
}
