import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {ncMotionRecords} from './nc-test-parser.mjs';
import {flatSweepAt} from './flat-sweep.mjs';

// #15 only: G54 in model coordinates, flat end mill, one pocket per program,
// no clamps, G0/G1 Mach3. Fail closed on arcs or any other unsupported mode.
// Simulation supplies time/labels only after matching the rounded NC geometry.
const pitchMM=.05,spacingMM=.02,binDeg=.5,bins=180/binDeg,cell=pitchMM**2;
const halfDiagonal=pitchMM/Math.SQRT2,levels=[-2.5,-4.5],floor=-5;
const snapshots=new WeakMap();
const clamp=t=>Math.max(0,Math.min(1,t));
const length=(a,b)=>Math.hypot(b[0]-a[0],b[1]-a[1],b[2]-a[2]);
function decode(nc,plan,p,result){
 const lines=nc.replace(/\([^)]*\)/g,'').split(/\r?\n/).map(s=>s.trim()).filter(Boolean);
 assert.equal(lines.shift(),'G21 G17 G90 G94 G40 G49 G80');
 const control=lines.shift();
 assert.equal(control,result.p.pathControl==='exact'?'G54 G61':'G54 G64');
 assert.equal(lines.shift(),'G0 Z'+p.safe.toFixed(3));
 assert.equal(lines.shift(),'S'+p.rpm+' M3');
 assert.equal(lines.shift(),'G4 P3');
 assert.equal(lines.pop(),'M30');
 assert.equal(lines.pop(),'M5');
 assert.equal(lines[0],'G0 Z'+p.safe.toFixed(3));
 assert.match(lines[1],/^G0 X-?\d+\.\d+ Y-?\d+\.\d+$/);
 const stops=[];
 let exact=control.endsWith('G61');
 for(const line of lines.slice(2)){
  if(line==='G61'||line==='G64'){exact=line==='G61';continue;}
  assert.match(line,/^(?:G[01] )?[XYZ]-?\d+\.\d+(?: [XYZF]-?\d+\.\d+)*$/);
  stops.push(exact);
 }
 const {start,moves}=ncMotionRecords(['G0 Z'+p.safe.toFixed(3),...lines]);
 const [dwell,...segments]=plan.segments;
 assert.equal(dwell.kind,'dwell');
 assert.equal(dwell.end,3);
 assert.equal(start[2],p.safe);
 assert.equal(moves.length,segments.length,'NC block count');
 assert.equal(stops.length,moves.length,'unexpected zero-length NC motion');
 const labels=new Set((result.hybridLinks??[]).map(([i,j])=>i+','+j));
 for(const {path,point} of result.adaptive2d.clearedLinks??[])labels.add(path+','+point);
 let a=start,previous;
 const commands=moves.map(([mode,x,y,z,feed],i)=>{
  const b=[x,y,z],s=segments[i],{pathIndex:path,pointIndex:point,motionGeometry:geometry}=s;
  assert.ok(length(a,s.a)<1e-8&&length(b,s.b)<1e-8,'NC/simulation XYZ at '+i);
  assert.equal(mode==='G0',s.kind==='rapid');
  assert.equal(stops[i],geometry.exactStop,'NC/simulation stop at '+i);
  assert.equal(feed,s.feed);
  const mm=length(a,b),vertical=x===a[0]&&y===a[1];
  const declaredLink=!!s.link||labels.has(path+','+point);
  const kind=mode==='G0'?(z>a[2]?'retract':'rapid'):
   vertical?'plunge':feed===p.plunge?'helix':declaredLink?'link':'cut';
  assert.equal(feed,mode==='G0'?3000:kind==='helix'||vertical?p.plunge:p.feed);
  assert.ok(!vertical||mode==='G0'||z<a[2]);
  assert.ok(vertical||z===a[2]||kind==='helix'&&z<a[2],'unexpected Z motion');
  const heading=vertical?null:Math.atan2(y-a[1],x-a[0]);
  const turn=heading==null||previous==null?0:Math.acos(Math.cos(heading-previous))*180/Math.PI;
  const command={a,x,y,z,mm,feed,kind,angle:0,area:0,volume:0,declaredLink,turn,stop:stops[i],
   path,point:point??0,seconds:s.end-s.start,nominalSeconds:60*mm/feed};
  previous=heading;a=b;
  return command;
 });
 assert.equal(a[2],p.safe);
 return {commands,segments};
}

function distance2(x,y,m){
 const dx=x-m.a[0],dy=y-m.a[1],t=clamp((dx*m.u+dy*m.v)*m.inv);
 return (dx-m.u*t)**2+(dy-m.v*t)**2;
}
function segment(a,b){
 const u=b[0]-a[0],v=b[1]-a[1];
 return {a,b,u,v,inv:1/(u*u+v*v||1)};
}

// Reoccupying a previously visited tool axis proves the entire vertical
// column is open, even for a landing between two exported vertices. Work
// on the 0.001 mm NC lattice so a nearly collinear point cannot qualify.
function visited(m,x,y,z){
 const units=n=>Math.round(n*1000);
 const u=units(m.u),v=units(m.v),dx=units(x-m.a[0]),dy=units(y-m.a[1]);
 const q=u*u+v*v,t=dx*u+dy*v;
 return q>0&&dx*v===dy*u&&t>=0&&t<=q&&
  units(m.a[2]-z)*(q-t)+units(m.b[2]-z)*t<=0;
}

// Analytic boundaries for the synthetic circles, CCW orthogonal polygons
// and separated round islands. The reachable offset rounds each convex
// corner with a cutter-radius arc. A sharp corner is not residual stock.
function domain({outer,islands},radius,allowance){
 const edges=[],corners=[];
 if(Array.isArray(outer))for(let i=0;i<outer.length;i++){
  const {x,y}=outer[i],next=outer[(i+1)%outer.length],prev=outer[(i+outer.length-1)%outer.length];
  const edge=segment([x,y],[next.x,next.y]);
  assert.ok(!edge.u||!edge.v);
  edges.push(edge);
  if((x-prev.x)*edge.v>(y-prev.y)*edge.u){
   corners.push({x,y,sx:Math.sign(next.x+prev.x-2*x),sy:Math.sign(next.y+prev.y-2*y)});
  }
 }
 function wall(x,y){
  if(!edges.length)return outer.r-Math.hypot(x-outer.x,y-outer.y);
  let inside=false,d=Infinity;
  for(const e of edges){
   if((e.a[1]>y)!==(e.b[1]>y)&&x<e.a[0])inside=!inside;
   d=Math.min(d,distance2(x,y,e));
  }
  return (inside?1:-1)*Math.sqrt(d);
 }
 function margin(m){
  const {a,b}=m;
  let d=Math.min(wall(...a),wall(...b));
  for(const e of edges){
   d=Math.min(d,Math.sqrt(distance2(...e.a,m)));
   const den=m.u*e.v-m.v*e.u;
   if(!den)continue;
   const dx=e.a[0]-a[0],dy=e.a[1]-a[1],t=(dx*e.v-dy*e.u)/den,s=(dx*m.v-dy*m.u)/den;
   if(t>=0&&t<=1&&s>=0&&s<=1)d=Math.min(0,d);
  }
  let island=Infinity;
  for(const h of islands)island=Math.min(island,Math.sqrt(distance2(h.x,h.y,m))-h.r);
  return [d-radius,island-radius];
 }
 const guard=radius+allowance;
 function reachable(x,y){
  if(wall(x,y)<allowance)return false;
  for(const h of islands)if((x-h.x)**2+(y-h.y)**2<(h.r+allowance)**2)return false;
  for(const c of corners){
   const u=(x-c.x)*c.sx,v=(y-c.y)*c.sy;
   if(u>=0&&v>=0&&u<guard&&v<guard&&(guard-u)**2+(guard-v)**2>radius**2)return false;
  }
  return true;
 }
 const xs=edges.length?outer.map(q=>q.x):[outer.x-outer.r,outer.x+outer.r];
 const ys=edges.length?outer.map(q=>q.y):[outer.y-outer.r,outer.y+outer.r];
 const x0=Math.min(...xs),y0=Math.min(...ys);
 const nx=Math.ceil((Math.max(...xs)-x0)/pitchMM),ny=Math.ceil((Math.max(...ys)-y0)/pitchMM);
 const target=new Uint8Array(nx*ny);
 for(let j=0;j<ny;j++)for(let i=0;i<nx;i++)target[j*nx+i]=+reachable(x0+(i+.5)*pitchMM,y0+(j+.5)*pitchMM);
 return {x0,y0,nx,ny,target,margin,height:new Float64Array(nx*ny)};
}

// A cell is either untouched, wholly inside a prior sweep, or straddles
// one or more capsule boundaries. Only the latter need exact point queries.
// The engagement oracle never rounds a probe to the nearest raster center.
function layer(g,z,r,tolerance){
 const {nx,ny,x0,y0,height}=g,n=nx*ny;
 const clear=new Uint8Array(n),fringe=new Array(n),coverage=new Uint8Array(n),sweeps=[];
 const rr=r*r,full=(r-halfDiagonal)**2,possible=(r+halfDiagonal)**2,reach=(r+tolerance)**2;
 function has(x,y){
  const i=Math.floor((x-x0)/pitchMM),j=Math.floor((y-y0)/pitchMM);
  if(i<0||j<0||i>=nx||j>=ny)return false;
  const id=j*nx+i;
  if(clear[id])return true;
  const list=fringe[id];
  if(list)for(let k=list.length-1;k>=0;k--)if(distance2(x,y,list[k])<=rr+1e-12)return true;
  return false;
 }
 function accept(m,command){
  const {a,b}=m,low=Math.min(a[2],b[2]),high=Math.max(a[2],b[2]);
  const transfer=['rapid','retract','plunge'].includes(command.kind);
  const ramp=low!==high&&!transfer;
  // A descending line touches its final Z plane only at its endpoint.
  const planar=ramp?segment(b,b):m;
  if(!transfer&&low===z)sweeps.push(planar);
  const pad=r+Math.max(tolerance,halfDiagonal);
  const i0=Math.max(0,Math.floor((Math.min(a[0],b[0])-pad-x0)/pitchMM));
  const j0=Math.max(0,Math.floor((Math.min(a[1],b[1])-pad-y0)/pitchMM));
  const i1=Math.min(nx-1,Math.floor((Math.max(a[0],b[0])+pad-x0)/pitchMM));
  const j1=Math.min(ny-1,Math.floor((Math.max(a[1],b[1])+pad-y0)/pitchMM));
  let removed=0,volume=0;
  for(let j=j0;j<=j1;j++)for(let i=i0;i<=i1;i++){
   const k=j*nx+i;
   if(!transfer&&clear[k])continue;
   const x=x0+(i+.5)*pitchMM,y=y0+(j+.5)*pitchMM;
   if(transfer||ramp){
    const tip=flatSweepAt(m,x,y,r);
    if(height[k]-tip>1e-9){
     volume+=height[k]-tip;
     if(transfer)removed++;
     else height[k]=tip;
    }
    if(transfer||low>z)continue;
   }
   const d2=distance2(x,y,planar);
   if(d2<=reach&&coverage[k]===0)coverage[k]=1;
   if(d2<=rr+1e-12&&coverage[k]!==2){
    if(!ramp)volume+=height[k]-z;
    height[k]=z;
    removed++;coverage[k]=2;
   }
   if(d2<=full){clear[k]=1;fringe[k]=undefined;}
   else if(d2<=possible)(fringe[k]??=[]).push(planar);
  }
  command.area=removed*cell;
  command.volume=volume*cell;
 }
 function witness(k){
  const x=x0+(k%nx+.5)*pitchMM,y=y0+(Math.floor(k/nx)+.5)*pitchMM;
  let d=Infinity;
  for(const m of sweeps)d=Math.min(d,distance2(x,y,m));
  return {x,y,gapMM:Math.sqrt(d)-r};
 }
 return {z,coverage,has,accept,witness,radialMinMM:Infinity};
}

function summarize(g,l,before){
 const {coverage,z,radialMinMM}=l;
 let target=0,covered=0,beyond=0,lostSamples=0,newBeyondSamples=0,gainedSamples=0,beyondWitness=null;
 for(let k=0;k<g.target.length;k++)if(g.target[k]){
  target++;
  if(coverage[k]===2)covered++;
  if(!coverage[k]){
   beyond++;
   beyondWitness??=l.witness(k);
  }
  if(before){
   if(before[k]===2&&coverage[k]!==2)lostSamples++;
   if(before[k]!==2&&coverage[k]===2)gainedSamples++;
   if(before[k]&&!coverage[k])newBeyondSamples++;
  }
 }
 return {z,radialMinMM,targetMM2:target*cell,coveredMM2:covered*cell,coveragePct:100*covered/target,
  residualMM2:(target-covered)*cell,beyondMM2:beyond*cell,beyondWitness,lostSamples,gainedSamples,newBeyondSamples,
  digest:createHash('sha256').update(coverage).digest('hex')};
}

// Inverse of distance in a trapezoidal speed profile. Acceleration and
// deceleration matter for a short excess at the end of a stopped command.
function elapsed(m,d){
 if(d<=0)return 0;
 if(d>=m.length)return m.duration;
 const time=(v,s)=>(Math.sqrt(v*v+2*m.acceleration*s)-v)/m.acceleration;
 if(d<m.accelerationDistance)return time(m.entrySpeed,d);
 if(d<=m.accelerationDistance+m.cruiseDistance)return m.accelerationTime+(d-m.accelerationDistance)/m.peakSpeed;
 return m.duration-time(m.exitSpeed,m.length-d);
}
function distribution(){
 const weights=new Float64Array(bins+1);
 const result={peakDeg:0,mm:0,seconds:0,simulatedSeconds:0,aboveMM:0,aboveSeconds:0,aboveSimulatedSeconds:0};
 function add(c,motion,values,target){
  const n=values.length,step=c.mm/n;
  result.mm+=c.mm;result.seconds+=c.nominalSeconds;result.simulatedSeconds+=c.seconds;
  result.peakDeg=Math.max(result.peakDeg,c.angle);
  for(let i=0;i<n;i++){
   weights[values[i]]+=step;
   if(values[i]*binDeg>target){
    result.aboveMM+=step;result.aboveSeconds+=c.nominalSeconds/n;
    result.aboveSimulatedSeconds+=elapsed(motion,(i+1)*step)-elapsed(motion,i*step);
   }
  }
 }
 function percentile(f){
  let sum=0;
  for(let i=0;i<=bins;i++)if((sum+=weights[i])>=f*result.mm)return i*binDeg;
 }
 return {add,report:()=>({...result,p50Deg:percentile(.5),p95Deg:percentile(.95),p99Deg:percentile(.99)})};
}

// Measure the leading semicircle at the tip, not force or axial flute load.
// A descending helix in solid stock reaches a new depth at every sample.
// A flat finishing orbit instead sees the stock already swept at that Z.
function engagement(m,c,l,r){
 const n=Math.ceil(c.mm/spacingMM),values=new Uint16Array(n);
 if(m.a[2]!==m.b[2]){
  c.angle=180;
  return values.fill(bins);
 }
 const dx=new Float64Array(bins),dy=new Float64Array(bins),heading=Math.atan2(m.v,m.u);
 for(let i=0;i<bins;i++){
  const angle=heading+Math.PI*((i+.5)/bins-.5);
  dx[i]=r*Math.cos(angle);dy[i]=r*Math.sin(angle);
 }
 function probe(t){
  const x=m.a[0]+t*m.u,y=m.a[1]+t*m.v;
  let count=0;
  for(let i=0;i<bins;i++)if(!l.has(x+dx[i],y+dy[i]))count++;
  return count;
 }
 // Use midpoint quadrature for distances, and include both ends for peaks.
 let peak=Math.max(probe(Math.min(.0001/c.mm,.001)),probe(1));
 for(let j=0;j<n;j++)peak=Math.max(peak,values[j]=probe((j+.5)/n));
 c.angle=peak*binDeg;
 return values;
}

// Commands carry NC endpoints (a, x/y/z), mm and feed, peak angle in
// degrees, area in the target plane (mm²), removed volume in mm³, entry
// turn in degrees and simulated/nominal seconds. Transfers report would-be
// contact without crediting it as a cut. The optional original report is
// used for a cell-by-cell comparison before its masks are discarded.
export function replay15(fixture,result,nc,plan,baseline){
 const {p,pockets,options}=fixture,r=p.diameter/2;
 assert.equal(pockets.length,1);
 assert.equal(options.fixtures.length,0);
 assert.equal(p.tool,'flat');
 assert.deepEqual(result.adaptive2d.layers,levels);
 for(const key of ['diameter','flute','reach','shankDiameter','feed','plunge','step','allowance','depth','meshTolerance','safe'])
  assert.equal(result.p[key],p[key],key);
 assert.ok(p.flute>=-levels.at(-1)&&p.reach>=-levels.at(-1)&&p.shankDiameter<=p.diameter);
 const {commands,segments}=decode(nc,plan,p,result);
 const g=domain(pockets[0],r,p.allowance),clearing=distribution(),entry=distribution();
 const targetDeg=Math.acos(1-p.step/r)*180/Math.PI;
 const before=baseline&&snapshots.get(baseline),signature=JSON.stringify([pockets,r,p.allowance,p.meshTolerance]);
 if(baseline)assert.equal(before?.signature,signature,'original report for this pocket required');
 const masks=[],history=[],stats={pitchMM,spacingMM,binDeg,targetDeg,levels:[],radialMinMM:Infinity,axialMinMM:Infinity,
  wallMinMM:Infinity,islandMinMM:Infinity,linkRemovalMM2:0,rapidRemovalMM2:0,plungeRemovalMM2:0,
  submergedRapids:0,verticalChecks:0,unverifiedVerticals:0,declaredLinks:0,linkPeakDeg:0,commands};
 let l,depth=0;
 function finish(){
  assert.equal(depth,l.z,'missing layer');
  stats.levels.push(summarize(g,l,before?.masks[masks.length]));
  masks.push(l.coverage);
 }
 for(const [i,c] of commands.entries()){
  const m=segment(c.a,[c.x,c.y,c.z]),low=Math.min(c.a[2],c.z);
  if(low>=0)continue;
  if(!l||low<l.z){
   if(l)finish();
   assert.ok(levels[masks.length]!==undefined&&low>=levels[masks.length],'unexpected depth');
   l=layer(g,levels[masks.length],r,p.meshTolerance);
  }
  c.level=l.z;
  const [wall,island]=g.margin(m);
  c.radialMM=Math.min(wall,island);
  stats.wallMinMM=Math.min(stats.wallMinMM,wall);
  stats.islandMinMM=Math.min(stats.islandMinMM,island);
  stats.radialMinMM=Math.min(stats.radialMinMM,c.radialMM);
  stats.axialMinMM=Math.min(stats.axialMinMM,low-floor);
  l.radialMinMM=Math.min(l.radialMinMM,c.radialMM);
  if(c.kind==='rapid'||c.kind==='retract'||c.kind==='plunge'){
   assert.ok(!m.u&&!m.v,'submerged lateral rapid or plunge');
   stats.verticalChecks++;
   if(!history.some(prior=>visited(prior,c.x,c.y,low)))stats.unverifiedVerticals++;
   if(c.kind==='rapid')stats.submergedRapids++;
   l.accept(m,c);
   if(c.kind==='plunge')stats.plungeRemovalMM2+=c.area;
   else stats.rapidRemovalMM2+=c.area;
   continue;
  }
  const helix=c.kind==='helix';
  assert.ok(helix?c.a[2]===depth:c.z===l.z,'unexpected cut or entry depth');
  depth=c.z;
  const values=engagement(m,c,l,r);
  l.accept(m,c);
  history.push(m);
  // Link annotations are incomplete in both modes. Count actual air
  // travel separately, retaining the provenance of every explicit link.
  if(c.declaredLink)stats.declaredLinks++;
  if(!helix&&c.angle===0&&!c.area)c.kind='link';
  if(c.kind==='link'){
   stats.linkRemovalMM2+=c.area;
   stats.linkPeakDeg=Math.max(stats.linkPeakDeg,c.angle);
  }
  if(helix||c.kind==='cut'||c.area||c.angle)
   (helix?entry:clearing).add(c,segments[i].motion,values,targetDeg);
 }
 finish();
 assert.equal(masks.length,levels.length);
 if(!Number.isFinite(stats.islandMinMM))stats.islandMinMM=null;
 stats.clearing=clearing.report();stats.entry=entry.report();
 snapshots.set(stats,{signature,masks});
 return stats;
}

// A finishing sequence revisits the upper levels. Replay the NC in order,
// retaining the exact sweeps of *each* layer instead of resetting the stock
// when roughing ends. In particular every feed down to the seam must be air.
export function replayWallFinish(fixture,result,nc,plan){
 const {p,pockets}=fixture,r=p.diameter/2;
 const {finish}=result.adaptive2d;
 // When the first corner coincides with the last rough cut the post
 // repeats an explicit G0 XY at safe Z. The simulator omits that no-op.
 // Prove identical coordinates and safe Z before aligning indices.
 const lines=nc.split('\n');
 const aligned=lines.filter((line,i)=>{
  if(!/^G0 X-?[\d.]+ Y-?[\d.]+$/.test(line)||lines[i-1]!=='G0 Z'+p.safe.toFixed(3))return true;
  const endpoint=lines[i-2]?.match(/^(?:G1 )?(X-?[\d.]+ Y-?[\d.]+) Z-?[\d.]+(?: F[\d.]+)?$/);
  return !endpoint||line!=='G0 '+endpoint[1];
 });
 const {commands}=decode(aligned.join('\n'),plan,p,result);
 const g=domain(pockets[0],r,p.allowance),history=[];
 const states=finish.levels.map(z=>layer(g,z,r,p.meshTolerance));
 const targetDeg=Math.acos(1-p.step/r)*180/Math.PI;
 const measure=()=>({wall:Infinity,island:Infinity,peak:0});
 const rough=measure(),wall=measure();
 let verticals=0;
 for(const c of commands){
  const m=segment(c.a,[c.x,c.y,c.z]),low=Math.min(c.a[2],c.z);
  if(low>=0)continue;
  const l=states.find(s=>s.z<=low);
  assert.ok(l,'below final level');
  const [outer,inner]=g.margin(m);
  assert.ok(Math.min(outer,inner)>=p.allowance-1e-8,'final stock');
  if(['rapid','retract','plunge'].includes(c.kind)){
   assert.ok(!m.u&&!m.v&&history.some(prior=>visited(prior,c.x,c.y,low)),'vertical outside cleared column');
   l.accept(m,c);
   assert.equal(c.area,0);
   verticals++;
   continue;
  }
  const phase=c.path>=finish.start?wall:rough;
  phase.wall=Math.min(phase.wall,outer);
  phase.island=Math.min(phase.island,inner);
  l.radialMinMM=Math.min(l.radialMinMM,outer,inner);
  if(c.kind==='helix')assert.equal(phase,rough);
  else{
   assert.equal(c.z,l.z);
   engagement(m,c,l,r);
   phase.peak=Math.max(phase.peak,c.angle);
  }
  l.accept(m,c);
  if(c.declaredLink)assert.equal(c.area,0);
  history.push(m);
 }
 return {rough,wall,targetDeg,verticals,layers:states.map(l=>summarize(g,l))};
}
