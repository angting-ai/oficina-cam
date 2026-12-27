// @ts-check
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {generate,gcode} from '../../src/cam/engine.js';
import {motionPlan} from '../../src/simulation/simulation.js';
import {fixture} from './adaptive-2d-benchmark-fixtures.mjs';
import {ncMotionRecords} from './nc-test-parser.mjs';

export function pocket42({h=30,d=8,r=0,strategy,step=1,tol=.05}={}){
 const w=40;
 const outer=[];
 if(r){
  for(const [cx,cy,start] of [[w-r,r,-90],[w-r,h-r,0],[r,h-r,90],[r,r,180]]){
   for(let i=0;i<=24;i++){
    const t=(start+i*90/24)*Math.PI/180;
    outer.push([cx+r*Math.cos(t),cy+r*Math.sin(t)]);
   }
  }
 }else outer.push([0,0],[w,0],[w,h],[0,h]);
 const triangles=[[0,0,0,.04,0,0,0,.04,0],[0,0,-7,w,0,-7,w,h,-7],[0,0,-7,w,h,-7,0,h,-7]];
 const cavity={loops:[outer],planeZ:0,seed:[w/2,h/2],bounds:{min:[0,0],max:[w,h]}};
 const p={...fixture(false).p,diameter:d,shankDiameter:d,flute:20,reach:30,step,depth:3,meshTolerance:tol,areaCavities:[cavity]};
 if(strategy)p.adaptive2dStrategy=strategy;
 return {model:{size:[w,h,7],triangles},p};
}

// A separate 0.25 mm spatial index. A tile is full only if the whole
// circumscribed disk was cut. Boundary queries use exact segment distances.
function material(w,h,r,tol){
 const nx=w*4;
 const ny=h*4;
 const full=new Uint8Array(nx*ny);
 const edges=new Array(nx*ny);
 const half=Math.SQRT2/8;
 const pad=r+half+tol;
 function squared(m,x,y){
  const u=x-m.a[0];
  const v=y-m.a[1];
  const t=Math.max(0,Math.min(1,(m.dx*u+m.dy*v)*m.inv));
  return (u-t*m.dx)**2+(v-t*m.dy)**2;
 }
 function add(m){
  const {a,b}=m;
  const x1=Math.min(nx-1,Math.floor(4*(Math.max(a[0],b[0])+pad)));
  const y1=Math.min(ny-1,Math.floor(4*(Math.max(a[1],b[1])+pad)));
  const x0=Math.max(0,Math.floor(4*(Math.min(a[0],b[0])-pad)));
  for(let j=Math.max(0,Math.floor(4*(Math.min(a[1],b[1])-pad)));j<=y1;j++)for(let i=x0;i<=x1;i++){
   const k=j*nx+i;
   if(full[k])continue;
   const d=squared(m,(i+.5)/4,(j+.5)/4);
   if(d<=(r-half)**2){
    full[k]=1;
    edges[k]=null;
   }else if(d<=pad*pad)(edges[k]??=[]).push(m);
  }
 }
 function clear(x,y,extra=0){
  const k=Math.floor(y*4)*nx+Math.floor(x*4);
  if(full[k])return true;
  const list=edges[k];
  for(let i=(list?.length??0)-1;i>=0;i--)if(squared(list[i],x,y)<=(r+extra)**2+1e-10)return true;
  return false;
 }
 function beyond(corner,allowance){
  const c=Math.max(r+allowance,corner);
  let count=0;
  for(let k=0;k<full.length;k++)if(!full[k]){
   for(let i=0;i<10;i++)for(let j=0;j<10;j++){
    const x=(k%nx+(i+.5)/10)/4;
    const y=(Math.floor(k/nx)+(j+.5)/10)/4;
    const u=Math.min(x,w-x);
    const v=Math.min(y,h-y);
    if(Math.hypot(Math.max(0,c-u),Math.max(0,c-v))>c-allowance)continue;
    if(clear(x,y,tol))continue;
    assert.ok(Math.min(u,v)<r+allowance,'interior gap');
    count++;
   }
  }
  return count*.025**2;
 }
 function column(x,y){
  for(let i=-40*r;i<=40*r;i++)for(let j=-40*r;j<=40*r;j++){
   if(i*i+j*j<=(40*r)**2&&!clear(x+i/40,y+j/40))return false;
  }
  return true;
 }
 return {add,clear,beyond,column};
}

// Leading half-circle, 0.5 degree bins at both ends and every <=0.025 mm.
// A single contact arc has two endpoints, each rounded by <=0.25 degree.
// Keep that same absolute allowance even for fragmented contacts.
function contact(m,r,stock){
 const heading=Math.atan2(m.dy,m.dx);
 const n=Math.ceil(Math.hypot(m.dx,m.dy)/.025);
 const xs=new Float64Array(360);
 const ys=new Float64Array(360);
 for(let i=0;i<360;i++){
  const t=heading+Math.PI*((i+.5)/360-.5);
  xs[i]=r*Math.cos(t);
  ys[i]=r*Math.sin(t);
 }
 let peak=0;
 for(let j=0;j<=n;j++){
  const x=m.a[0]+m.dx*j/n;
  const y=m.a[1]+m.dy*j/n;
  let count=0;
  for(let i=0;i<360;i++)if(!stock.clear(x+xs[i],y+ys[i]))count++;
  peak=Math.max(peak,count/2);
 }
 return peak;
}

export function replay42(result,nc,corner=0,frame=[0,0,...result.modelSize]){
 const {p}=result;
 const [ox,oy,w,h]=frame;
 const radius=p.diameter/2;
 const wall=radius+p.allowance;
 const {moves,start}=ncMotionRecords(nc.split(/\r?\n/));
 const {segments}=motionPlan(result);
 assert.equal(moves.length,segments.length);
 const levels=result.adaptive2d.layers;
 const stocks=levels.map(()=>material(w,h,radius,p.meshTolerance));
 const peaks=levels.map(()=>0);
 const landings=new Map();
 const links=new Set((result.hybridLinks??[]).map(([i,j])=>i+','+j));
 for(const {path,point} of result.adaptive2d.clearedLinks)links.add(path+','+point);
 let a=[start[0]-ox,start[1]-oy,start[2]];
 const shift=[ox,oy,0];
 for(const [i,[mode,mx,my,z,feed]] of moves.entries()){
  const x=mx-ox;
  const y=my-oy;
  const b=[x,y,z];
  const s=segments[i];
  assert.ok(b.every((v,j)=>Math.abs(v+shift[j]-s.b[j])<1e-8&&Math.abs(a[j]+shift[j]-s.a[j])<1e-8));
  assert.equal(mode==='G0',s.kind==='rapid');
  const dx=x-a[0];
  const dy=y-a[1];
  const low=Math.min(z,a[2]);
  if(low<0){
   // Convex boundary, so both rounded endpoints suffice for each chord.
   const u=Math.min(x,w-x);
   const v=Math.min(y,h-y);
   assert.ok(Math.min(u,v)>=wall-1e-8);
   if(corner){
    for(let j=0;j<24;j++){
     const t=Math.PI*(j+.5)/48;
     assert.ok((corner-u)*Math.cos(t)+(corner-v)*Math.sin(t)<=corner*Math.cos(Math.PI/96)-wall+1e-8);
    }
   }
   const key=x+','+y;
   if(mode==='G0'||!dx&&!dy){
    assert.ok(!dx&&!dy,'lateral rapid below stock');
    const stock=stocks[levels.findIndex(level=>level<=low+1e-9)];
    assert.ok(landings.get(key)<=low+1e-9||stock.column(x,y),'unproven column '+key+' at '+low);
   }else{
    landings.set(key,Math.min(z,landings.get(key)??0));
    if(z===a[2]){
     const layer=levels.indexOf(z);
     const stock=stocks[layer];
     assert.ok(stock);
     const m={a,b,dx,dy,inv:1/(dx*dx+dy*dy)};
     if(feed!==p.plunge){
      assert.equal(feed,p.feed);
      const angle=contact(m,radius,stock);
      if(s.link||links.has(s.pathIndex+','+s.pointIndex))assert.equal(angle,0,'link intersects fresh stock');
      peaks[layer]=Math.max(peaks[layer],angle);
     }
     stock.add(m);
    }else assert.equal(feed,p.plunge);
   }
  }
  a=b;
 }
 const limit=Math.acos(1-p.step/radius)*180/Math.PI;
 const beyond=stocks.map(s=>s.beyond(corner,p.allowance));
 assert.ok(peaks.every(a=>a>0&&a<=limit+.5),JSON.stringify(peaks));
 const reachable=(w-2*p.allowance)*(h-2*p.allowance)-(4-Math.PI)*Math.max(radius,corner-p.allowance)**2;
 assert.ok(beyond.every(area=>area<=reachable*.0025));
 return {peaks,beyond};
}

export function verify42(options,hash){
 const {model,p}=pocket42(options);
 const start=performance.now();
 const result=generate(model,p);
 const seconds=(performance.now()-start)/1000;
 assert.deepEqual(result.adaptive2d.layers,[-3,-6,-6.8]);
 for(const key of ['step','meshTolerance','diameter','allowance','depth','feed','adaptive2dStrategy']){
  assert.equal(result.p[key],p[key]);
 }
 const nc=gcode(result);
 if(hash)assert.equal(createHash('sha256').update(nc).digest('hex'),hash);
 const {peaks,beyond}=replay42(result,nc,options.r);
 if(!options.strategy||options.tol===.2)assert.deepEqual(beyond,[0,0,0]);
 if(options.strategy){
  const a=result.adaptive2d;
  assert.ok(a.remainingBeyondTolerance===0||a.remainingArea<=a.reachableArea*.0025);
  if(!hash)assert.ok(beyond.every(area=>area<.05));
  if(options.strategy==='trochoidal')assert.ok(a.trochoidal.cycles>0);
 }
 console.log(options,{seconds,peaks,beyond,grid:result.adaptive2d.remainingBeyondTolerance});
 return result;
}
