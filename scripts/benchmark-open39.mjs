// Run from the repository root. Optional arguments are case and/or mode names.
// This only generates and decodes NC strings in memory. No controller I/O.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {mkdirSync,mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {open39Case,open39IDs,open39Modes} from '../tests/helpers/open39-cases.mjs';
import {ncMotionRecords,ncDuration} from '../tests/helpers/nc-test-parser.mjs';
import {flatSweepAt} from '../tests/helpers/flat-sweep.mjs';

const ref='04831e491c027428a2b2acb0f8b4cf504279fea6',dir='artifacts/qa39';
const pitch=.05,spacing=.02,bin=.5,stockPitch=.1;
const distance2=(x,y,{a,u,v,inv})=>{
 const dx=x-a[0],dy=y-a[1],t=Math.max(0,Math.min(1,(dx*u+dy*v)*inv));
 return (dx-u*t)**2+(dy-v*t)**2;
};
function line(a,b){
 const u=b[0]-a[0],v=b[1]-a[1];
 return {a,b,u,v,inv:1/(u*u+v*v||1)};
}

// Spatial hash of exact swept capsules. The grid only accelerates queries.
// A disk smaller than the tool by a half-diagonal certifies an entire cell.
function plane(w,h,r,tol){
 const step=.25,nx=Math.ceil(w/step),ny=Math.ceil(h/step),pad=r+tol+step/Math.SQRT2;
 const full=new Uint8Array(nx*ny),lists=Array(nx*ny);
 const inside=(r-step/Math.SQRT2)**2;
 function accept(m){
  const {a,b}=m;
  const i0=Math.max(0,Math.floor((Math.min(a[0],b[0])-pad)/step)),i1=Math.min(nx-1,Math.floor((Math.max(a[0],b[0])+pad)/step));
  const j0=Math.max(0,Math.floor((Math.min(a[1],b[1])-pad)/step)),j1=Math.min(ny-1,Math.floor((Math.max(a[1],b[1])+pad)/step));
  for(let j=j0;j<=j1;j++)for(let i=i0;i<=i1;i++){
   const k=j*nx+i;
   if(full[k])continue;
   const d=distance2((i+.5)*step,(j+.5)*step,m);
   if(d<=inside){full[k]=1;lists[k]=null;}
   else if(d<=pad*pad)(lists[k]??=[]).push(m);
  }
 }
 function covered(x,y,reach=r){
  if(x<0||x>w||y<0||y>h)return true; // air outside the actual blank
  const k=Math.min(ny-1,Math.floor(y/step))*nx+Math.min(nx-1,Math.floor(x/step));
  if(full[k])return true;
  const list=lists[k];
  if(list)for(let i=list.length-1;i>=0;i--)if(distance2(x,y,list[i])<=reach*reach+1e-12)return true;
  return false;
 }
 return {accept,covered};
}

// #15 leading-semicircle convention. The helix/plunge feed is separate.
// Include the end and a point immediately after the beginning of each block.
function engagement(m,r,covered){
 const n=Math.ceil(Math.hypot(m.u,m.v)/spacing),heading=Math.atan2(m.v,m.u);
 const bins=180/bin,dx=new Float64Array(bins),dy=new Float64Array(bins);
 for(let i=0;i<bins;i++){
  const a=heading+Math.PI*((i+.5)/bins-.5);
  dx[i]=r*Math.cos(a);dy[i]=r*Math.sin(a);
 }
 let peak=0;
 for(let j=-1;j<=n;j++){
  const t=j<0?.00001:j===n?1:(j+.5)/n,x=m.a[0]+m.u*t,y=m.a[1]+m.v*t;
  let count=0;
  for(let i=0;i<bins;i++)if(!covered(x+dx[i],y+dy[i]))count++;
  peak=Math.max(peak,count);
 }
 return peak*bin;
}

function residual(f,z,stock){
 const {p,regions,model:{size:[w]}}=f,r=p.diameter/2,s=p.allowance;
 let target=0,residual=0,beyond=0,corners=0,missedCorners=0,missedEdgeSamples=0,beyondWitness=null;
 for(const {x0,x1,y0,y1} of regions){
  const left=x0===0,right=x1===w;
  const lo=y0+s,hi=y1-s;
  for(const x of [left?x0:null,right?x1:null])if(x!==null){
   const n=Math.ceil((hi-lo)/spacing);
   corners+=2;
   for(let i=0;i<=n;i++)if(!stock.covered(x,lo+(hi-lo)*i/n,r+p.meshTolerance)){
    missedEdgeSamples++;
    if(i===0||i===n)missedCorners++;
   }
  }
  for(let x=x0+pitch/2;x<x1;x+=pitch)for(let y=lo+pitch/2;y<hi;y+=pitch){
   // Exclude only physically unreachable closed corners, never open ones.
   const dx=Math.max(0,left?0:x0+s+r-x,right?0:x-x1+s+r),dy=Math.max(0,lo+r-y,y-hi+r);
   if(dx*dx+dy*dy>r*r)continue;
   target++;
   if(!stock.covered(x,y)){
    residual++;
    if(!stock.covered(x,y,r+p.meshTolerance)){beyond++;beyondWitness??=[x,y];}
   }
  }
 }
 return {z,targetMM2:target*pitch**2,residualMM2:residual*pitch**2,beyondMM2:beyond*pitch**2,corners,missedCorners,missedEdgeSamples,beyondWitness};
}

// Independent height field for G0 and vertical feed contact. Neither counts
// as prior clearing. Use analytic flat-tool contact along sloping lines.
function heightField(w,h,r){
 const nx=Math.ceil(w/stockPitch),ny=Math.ceil(h/stockPitch),height=new Float64Array(nx*ny);
 return (m,transfer)=>{
  const {a,b}=m,z=Math.min(a[2],b[2]);
  const i0=Math.max(0,Math.floor((Math.min(a[0],b[0])-r)/stockPitch)),i1=Math.min(nx-1,Math.floor((Math.max(a[0],b[0])+r)/stockPitch));
  const j0=Math.max(0,Math.floor((Math.min(a[1],b[1])-r)/stockPitch)),j1=Math.min(ny-1,Math.floor((Math.max(a[1],b[1])+r)/stockPitch));
  let contact=0;
  for(let j=j0;j<=j1;j++)for(let i=i0;i<=i1;i++){
   const k=j*nx+i;
   if(height[k]<=z+1e-9)continue;
   const tip=flatSweepAt(m,(i+.5)*stockPitch,(j+.5)*stockPitch,r);
   if(height[k]>tip+1e-9){
    if(transfer)contact++;
    else height[k]=tip;
   }
  }
  return contact;
 };
}

// Distance to a rectangular obstacle, including side crossings between
// endpoints. Distances on interpolated G2/G3 chords have 0.001 mm sag.
function boxGap(m,x0,x1,y0,y1){
 let lo=0,hi=1;
 for(const [start,d,min,max] of [[m.a[0],m.u,x0,x1],[m.a[1],m.v,y0,y1]]){
  if(!d){if(start<min||start>max)hi=-1;continue;}
  const t0=(min-start)/d,t1=(max-start)/d;
  lo=Math.max(lo,Math.min(t0,t1));hi=Math.min(hi,Math.max(t0,t1));
 }
 if(hi>=lo)return 0;
 const gap=([x,y])=>Math.hypot(Math.max(0,x0-x,x-x1),Math.max(0,y0-y,y-y1));
 return Math.min(gap(m.a),gap(m.b),Math.sqrt(Math.min(distance2(x0,y0,m),distance2(x1,y0,m),
  distance2(x0,y1,m),distance2(x1,y1,m))));
}

function replay(f,api,result,lines,plan){
 const {model:{size:[w,h]},p,regions,id}=f,r=p.diameter/2;
 const {start,moves}=ncMotionRecords(lines),toModel=xyz=>api.fromWork(xyz,result.origin);
 let a=toModel(start),retracts=0,rapidContacts=0,plungeContacts=0,peakDeg=0,wallMM=Infinity,floorMM=Infinity;
 let bossMM=Infinity,linkContacts=0,linkPeakDeg=0;
 const links=new Set(result.hybridLinks?.map(([i,j])=>i+','+j));
 for(const {path,point} of result.adaptive2d?.clearedLinks??[])links.add(path+','+point);
 let minX=Infinity,maxX=-Infinity,clampMM=Infinity,feedMM=0,rapidMM=0;
 const levels=result.adaptive2d?.layers??result.adaptive3d.levels.map(l=>l.z);
 const check=['both','one','closed','multi'].includes(id),adaptive=f.mode!=='3d-regular';
 const masks=check?levels.map(()=>plane(w,h,r,p.meshTolerance)):[];
 const sweep=heightField(w+2*p.marginX,h,r),segments=plan.segments.filter(s=>s.kind!=='dwell');
 const arcs=lines.some(l=>/^G0?[23] /.test(l));
 if(!arcs)assert.equal(segments.length,moves.length);
 for(const [i,[code,x,y,z,feed]] of moves.entries()){
  const b=toModel([x,y,z]),m=line(a,b),rapid=code==='G0',vertical=!m.u&&!m.v;
  const length=Math.hypot(m.u,m.v,a[2]-b[2]);
  if(!arcs){
   const s=segments[i];
   assert.equal(s.kind==='rapid',rapid);
   assert.ok(b.every((v,k)=>Math.abs(v-s.b[k])<1e-7),'NC/simulation XYZ');
   if(!rapid)assert.equal(s.feed,feed);
  }
  if(rapid){rapidMM+=length;if(b[2]>a[2])retracts++;}
  else feedMM+=length;
  for(const c of f.options.fixtures)if(Math.min(a[2],b[2])<=c.z+c.height+c.clearance)
   clampMM=Math.min(clampMM,Math.sqrt(distance2(c.x,c.y,m))-r-c.diameter/2-c.clearance);
  if(Math.min(a[2],b[2])<0){
   minX=Math.min(minX,a[0],b[0]);maxX=Math.max(maxX,a[0],b[0]);
   const stockMove=p.marginX?line([a[0]+p.marginX,a[1],a[2]],[b[0]+p.marginX,b[1],b[2]]):m;
   const s=segments[i],link=!arcs&&(s.link||links.has(s.pathIndex+','+s.pointIndex));
   const hits=sweep(stockMove,rapid||vertical||link);
   if(link)linkContacts+=hits;
   if(rapid)rapidContacts+=hits;
   else if(vertical)plungeContacts+=hits;
   if(id==='multi')wallMM=Math.min(wallMM,boxGap(m,0,w,14,20)-r);
   if(id==='boss')bossMM=Math.min(bossMM,boxGap(m,1,2,8,12)-r);
   if(id==='irregular'){
    wallMM=Math.min(wallMM,boxGap(m,0,30,0,6)-r,boxGap(m,0,30,14,20)-r,boxGap(m,16,30,11,14)-r);
    const bottom=boxGap(m,16,30,6,11)<=r?-2.2:-3;
    floorMM=Math.min(floorMM,Math.min(a[2],b[2])-bottom);
   }else for(const q of [a,b]){
    const margin=Math.max(...regions.map(({x0,x1,y0,y1})=>Math.min(q[1]-y0,y1-q[1],x0>0?q[0]-x0:Infinity,x1<w?x1-q[0]:Infinity)));
    wallMM=Math.min(wallMM,margin-r);
    floorMM=Math.min(floorMM,q[2]+3);
   }
   if(!rapid&&!vertical)for(const [j,stock] of masks.entries()){
    const level=levels[j];
    // Deeper layers cannot repair this layer's measurements retroactively.
    if(Math.abs(Math.min(a[2],b[2])-level)>1e-9)continue;
    if(a[2]===level&&b[2]===level&&feed===p.feed&&adaptive){
     const angle=engagement(m,r,stock.covered);
     peakDeg=Math.max(peakDeg,angle);
     if(link)linkPeakDeg=Math.max(linkPeakDeg,angle);
    }
    // Clip a ramp at the plane before crediting any of its swept area.
    const t=a[2]===b[2]?0:(level-a[2])/(b[2]-a[2]),cross=[a[0]+m.u*t,a[1]+m.v*t,level];
    if(!link)stock.accept(a[2]>level?line(cross,b):b[2]>level?line(a,cross):m);
   }
  }
  a=b;
 }
 return {minX,maxX,wallMM,floorMM,clampMM,bossMM,linkContacts,linkPeakDeg,retracts,feedMM,rapidMM,rapidContacts,plungeContacts,
  targetDeg:adaptive?Math.acos(1-(p.adaptiveLoad??p.step)/r)*180/Math.PI:null,
  peakDeg:check&&adaptive?peakDeg:null,levels:masks.map((s,i)=>residual(f,levels[i],s))};
}

async function load(path){
 const engine=await import(pathToFileURL(join(path,'src/cam/engine.js')));
 const {motionPlan}=await import(pathToFileURL(join(path,'src/simulation/simulation.js')));
 const {defaultMachineProfile}=await import(pathToFileURL(join(path,'src/machines/machine-profile.js')));
 return {...engine,motionPlan,defaultMachineProfile};
}
async function original(){
 const tmp=mkdtempSync(join(dir,'snapshot-'));
 try{
  const tar=execFileSync('git',['archive','--format=tar',ref,'package.json','src'],{maxBuffer:64*1024*1024});
  execFileSync('tar',['-xf','-','-C',tmp],{input:tar});
  return await load(tmp);
 }finally{rmSync(tmp,{recursive:true,force:true});}
}
function measure(api,f,prior){
 const {model,p,options}=f,times=[];
 let result;
 const generate=()=>api.generate(model,p,()=>{},options);
 generate();
 for(let i=0;i<3;i++){
  const start=performance.now();
  result=generate();
  times.push(performance.now()-start);
 }
 const nc=api.gcode(result,options),lines=nc.split(/\r?\n/),plan=api.motionPlan(result,options.machine);
 const nominal=api.motionPlan(result).duration,cycle=plan.duration;
 assert.ok(Number.isFinite(cycle)&&cycle>0);
 assert.ok(Math.abs(ncDuration(lines)-nominal)<1e-6,'nominal NC duration');
 const digest=createHash('sha256').update(nc).digest('hex');
 const proof=digest===prior?.digest?prior.proof:replay(f,api,result,lines,plan);
 return {digest,nominal,cycle,generationMS:times.slice().sort((a,b)=>a-b)[1],samplesMS:times,proof};
}

function verify(f,baseline,current){
 const {id,p}=f,b=baseline.proof,c=current.proof;
 assert.ok(c,'expected a generated program for '+f.id+' '+f.mode);
 assert.ok(c.floorMM>=p.allowance-1e-8&&c.wallMM>=p.allowance-1e-8,'wall or floor allowance');
 assert.ok(c.clampMM>=0&&c.bossMM>=p.allowance-1e-8,'fixture or boss clearance');
 assert.equal(c.rapidContacts+c.plungeContacts+c.linkContacts,0,'transfer contacts');
 if(c.peakDeg!==null){
  assert.ok(c.peakDeg<=c.targetDeg,'engagement');
  assert.equal(c.linkPeakDeg,0,'link engagement');
 }
 if(id!=='both'&&id!=='one'&&!(id==='multi'&&p.operation==='adaptive2d')){
  assert.equal(current.digest,baseline.digest,'changed control NC on '+id);
  return;
 }
 assert.equal(c.levels.length,2);
 assert.equal(b.levels.length,c.levels.length);
 for(const [i,level] of c.levels.entries()){
  assert.equal(level.z,b.levels[i].z);
  assert.equal(level.missedEdgeSamples,0,'open edge coverage');
  assert.ok(level.residualMM2<=b.levels[i].residualMM2&&level.beyondMM2<=b.levels[i].beyondMM2,'residual regression');
 }
}

const args=process.argv.slice(2),select=names=>args.some(a=>names.includes(a))?names.filter(a=>args.includes(a)):names;
assert.ok(args.every(a=>open39IDs.includes(a)||open39Modes.includes(a)),'Unknown case or mode');
mkdirSync(dir,{recursive:true});
const before=await original(),after=await load('.'),rows=[];
console.log('Case and mode | baseline -> current: simulated seconds, residual mm², peak degrees, wall mm, rapid and plunge contacts');
for(const id of select(open39IDs))for(const mode of select(open39Modes)){
 const f=open39Case(id,mode);
 f.options.machine=before.defaultMachineProfile(); // same archived machine for both runs
 const baseline=measure(before,f),current=measure(after,f,baseline);
 rows.push({id,mode,baseline,current});
 writeFileSync(join(dir,'open39-'+(args.join('-')||'all')+'.json'),JSON.stringify({ref,pitch,stockPitch,spacing,bin,rows},null,2));
 const summary=r=>[r.cycle,r.proof.levels.at(-1)?.residualMM2,r.proof.peakDeg,r.proof.wallMM,r.proof.rapidContacts,r.proof.plungeContacts].map(x=>x?.toFixed(3)).join(' ');
 console.log(id,mode,summary(baseline),' -> ',summary(current));
 verify(f,baseline,current);
}
