import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {gcode} from '../../src/cam/engine.js';
import {motionPlan} from '../../src/simulation/simulation.js';
import {flatSweepAt} from './flat-sweep.mjs';

// Deliberately limited to the five flat-bottom, vertical-entry Mach3 fixtures.
// G54 is the front left of the stock top. The unknown approach to the first
// safe XY, controller blending, runout and machine dynamics are outside this test.
const pitch=.05, halfDiagonal=pitch/Math.SQRT2, floor=-5, arcError=.000102;
const samples=new WeakMap();
const distance=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1],a[2]-b[2]);

// Decode commanded arcs, not the simulation polyline or path certificates.
function* commands(program,p){
 const lines=program.replace(/\([^)]*\)/g,'').split(/\r?\n/).map(s=>s.trim()).filter(Boolean);
 assert.equal(lines.shift(),'G21 G17 G90 G94 G40 G49 G80');
 const ij=lines[0]==='G91.1';
 if(ij)lines.shift();
 assert.equal(lines.shift(),p.pathControl==='exact'?'G54 G61':'G54 G64');
 assert.equal(lines.shift(),'G0 Z'+p.safe.toFixed(3));
 assert.equal(lines.shift(),'S'+p.rpm+' M3');
 assert.equal(lines.shift(),'G4 P3');
 assert.equal(lines.pop(),'M30');
 assert.equal(lines.pop(),'M5');
 let a=[null,null,p.safe],mode=0,feed;
 for(const line of lines){
  const b=a.slice(),offset={};
  for(const word of line.split(/\s+/)){
   assert.match(word,/^(?:G[0123]|[XYZFIJ]-?\d+(?:\.\d+)?)$/);
   const key=word[0],value=Number(word.slice(1));
   if(key==='G')mode=value;
   else if(key==='F')feed=value;
   else if('XYZ'.includes(key))b['XYZ'.indexOf(key)]=value;
   else offset[key]=value;
  }
  if(a[0]===null&&line==='G0 Z'+p.safe.toFixed(3))continue;
  assert.ok(b.every(Number.isFinite));
  if(a[0]===null){
   assert.ok(mode===0&&b[2]===p.safe);
  }else if(distance(a,b)>0||mode>=2){
   const move={a,b,rapid:mode===0,feed:mode===0?3000:feed};
   if(mode>=2){
    assert.ok(ij&&a[2]===b[2]);
    const center=[a[0]+offset.I,a[1]+offset.J],radius=Math.hypot(offset.I,offset.J);
    assert.ok(Math.abs(Math.hypot(b[0]-center[0],b[1]-center[1])-radius)<=.000002);
    const angle=q=>Math.atan2(q[1]-center[1],q[0]-center[0]),start=angle(a),sign=mode===2?-1:1;
    let sweep=sign*(angle(b)-start);
    if(sweep<=0)sweep+=Math.PI*2;
    Object.assign(move,{center,radius,start,sign,sweep});
   }
   yield move;
  }
  a=b;
 }
 assert.equal(a[2],p.safe);
}

function arcPoint(m,t){
 const angle=m.start+m.sign*t*m.sweep;
 return [m.center[0]+m.radius*Math.cos(angle),m.center[1]+m.radius*Math.sin(angle),m.b[2]];
}

// Check both endpoints of every simulation sample and its nominal time.
// Grouping is local to one arc, so a skipped/duplicated command cannot drift.
function comparePlan(moves,plan,stats,result){
 const returns=new Set((result.contours?.optimization?.levelReturns??[]).filter(r=>r.span>0).map(r=>r.i-1));
 let i=0,seconds=0;
 for(const m of moves){
  const count=m.center?Math.max(2,Math.ceil(m.sweep/(2*Math.acos(1-.001/m.radius)))):1;
  let from=m.a;
  for(let k=1;k<=count;k++){
   const s=plan.segments[i++],to=k===count?m.b:arcPoint(m,k/count);
   assert.ok(s&&!!s.arc===!!m.center);
   assert.equal(s.kind==='rapid',m.rapid);
   assert.equal(s.feed,m.feed);
   stats.simulationMaxErrorMM=Math.max(stats.simulationMaxErrorMM,distance(from,s.a),distance(to,s.b));
   assert.ok(stats.simulationMaxErrorMM<1e-8,'NC/simulation XYZ mismatch at '+i);
   m.link=!!s.link;
   if(returns.has(s.pathIndex)&&s.kind==='cut'&&s.pointIndex===result.paths[s.pathIndex].length-1)m.levelReturn=true;
   from=to;
  }
  seconds+=60*(m.center?m.radius*m.sweep:distance(m.a,m.b))/m.feed;
 }
 assert.equal(i,plan.segments.length);
 assert.ok(Math.abs(seconds-plan.duration)<1e-7,'NC/simulation nominal duration');
}

function pointSegment(x,y,a,b){
 const dx=b.x-a.x,dy=b.y-a.y,q=dx*dx+dy*dy;
 const t=q?Math.max(0,Math.min(1,((x-a.x)*dx+(y-a.y)*dy)/q)):0;
 return Math.hypot(x-a.x-t*dx,y-a.y-t*dy);
}
// Positive inside the selected region, negative outside.
function signed(shape,x,y){
 if(!Array.isArray(shape))return shape.r-Math.hypot(x-shape.x,y-shape.y);
 let inside=false,d=Infinity;
 for(let i=0,j=shape.length-1;i<shape.length;j=i++){
  const a=shape[j],b=shape[i];
  if((a.y>y)!==(b.y>y)&&x<a.x+(b.x-a.x)*(y-a.y)/(b.y-a.y))inside=!inside;
  d=Math.min(d,pointSegment(x,y,a,b));
 }
 return inside?d:-d;
}
function clearance(pocket,x,y){
 let d=signed(pocket.outer,x,y);
 for(const hole of pocket.islands)d=Math.min(d,-signed(hole,x,y));
 return d;
}

// Exact minimum for a straight segment with endpoints in the same pocket.
// Include polygon vertices, edge crossings and closest approach to round islands.
function margin(pocket,a,b){
 const u={x:a[0],y:a[1]},v={x:b[0],y:b[1]};
 let d=Math.min(clearance(pocket,u.x,u.y),clearance(pocket,v.x,v.y));
 for(const shape of [pocket.outer,...pocket.islands]){
  if(!Array.isArray(shape)){
   if(shape!==pocket.outer)d=Math.min(d,pointSegment(shape.x,shape.y,u,v)-shape.r);
   continue;
  }
  const side=(p,q,r)=>(q.x-p.x)*(r.y-p.y)-(q.y-p.y)*(r.x-p.x);
  for(let i=0,j=shape.length-1;i<shape.length;j=i++){
   const c=shape[j],e=shape[i];
   if(side(u,v,c)*side(u,v,e)<0&&side(c,e,u)*side(c,e,v)<0)return 0;
   d=Math.min(d,pointSegment(c.x,c.y,u,v));
  }
 }
 return d;
}
function wallBound(grid,m){
 if(!m.center)return margin(grid,m.a,m.b);
 // The distance function is 1-Lipschitz. Deduct <=0.0001 mm sagitta
 // plus the maximum 0.000002 mm endpoint radius discrepancy from IJ rounding.
 const count=Math.ceil(m.sweep/(2*Math.acos(1-.0001/m.radius)));
 let d=Infinity,a=m.a;
 for(let i=1;i<=count;i++){
  const b=i===count?m.b:arcPoint(m,i/count);
  d=Math.min(d,margin(grid,a,b));
  a=b;
 }
 return d-arcError;
}

function stock(pocket){
 const s=pocket.outer,points=Array.isArray(s)?s:[{x:s.x-s.r,y:s.y-s.r},{x:s.x+s.r,y:s.y+s.r}];
 const xs=points.map(q=>q.x),ys=points.map(q=>q.y),x0=Math.min(...xs),y0=Math.min(...ys);
 const nx=Math.ceil((Math.max(...xs)-x0)/pitch),ny=Math.ceil((Math.max(...ys)-y0)/pitch);
 // Depth in tenths of a millimetre is exact for Z -2.5 and -4.5.
 return {...pocket,x0,y0,nx,ny,depth:new Uint8Array(nx*ny),whole:new Uint8Array(nx*ny),
  possible:new Uint8Array(nx*ny),fringe:new Uint8Array(nx*ny)};
}

function sweep(grid,m,r,stats,phase){
 const {x0,y0,nx,ny,depth,whole}=grid,{a,b,rapid}=m;
 const left=Math.min(a[0],b[0]),right=Math.max(a[0],b[0]),bottom=Math.min(a[1],b[1]),top=Math.max(a[1],b[1]);
 const depthMM=-Math.min(a[2],b[2]);
 // Axis-ordered rapids may visit the whole XY rectangle. Test every cell
 // touching its expanded envelope against fully cleared cells BEFORE the move.
 const padding=r+halfDiagonal+(m.center?m.radius*(1-Math.cos(m.sweep/2))+.000004:0);
 const i0=Math.floor((left-padding-x0)/pitch),j0=Math.floor((bottom-padding-y0)/pitch);
 const i1=Math.floor((right+padding-x0)/pitch),j1=Math.floor((top+padding-y0)/pitch);
 if(rapid)assert.ok(i0>=0&&i1<nx&&j0>=0&&j1<ny,'rapid outside pocket stock');
 let bite=0,deep=0;
 for(let j=Math.max(j0,0);j<=Math.min(j1,ny-1);j++)for(let i=Math.max(i0,0);i<=Math.min(i1,nx-1);i++){
  const x=x0+(i+.5)*pitch,y=y0+(j+.5)*pitch,k=j*nx+i;
  if(rapid){
   if(Math.hypot(Math.max(left-x,x-right,0),Math.max(bottom-y,y-top,0))>r+halfDiagonal)continue;
   stats.rapidChecks++;
   stats.rapidRemovalMM3+=Math.max(0,depthMM-depth[k]/10)*pitch*pitch;
   if(whole[k]/10<depthMM)assert.fail('rapid over uncleared material at '+x+','+y);
   continue;
  }
  // Bracket each cell with two concentric sweeps. A hit on the smaller
  // radius proves the whole cell is cut, a miss on the larger proves none.
  if(!Number.isFinite(flatSweepAt(m,x,y,r+halfDiagonal+.000002)))continue;
  grid.possible[k]=Math.max(grid.possible[k],10*depthMM);
  if(!Number.isFinite(flatSweepAt(m,x,y,r)))continue;
  bite=Math.max(bite,depthMM-depth[k]/10);
  if(depthMM-depth[k]/10>2.5){
   grid.fringe[k]=phase;
   deep++;
  }
  depth[k]=Math.max(depth[k],10*depthMM);
  if(Number.isFinite(flatSweepAt(m,x,y,r-halfDiagonal-.000002)))whole[k]=Math.max(whole[k],10*depthMM);
 }
 stats.maxLocalBiteMM=Math.max(stats.maxLocalBiteMM,bite);
 stats.deepFringeMM2+=deep*pitch*pitch;
 if(phase===2)stats.firstCutFringeMM2+=deep*pitch*pitch;
 if(phase===3)stats.linkFringeMM2+=deep*pitch*pitch;
 return bite;
}

function coverage(grids,p,stats,baseline){
 const hash=createHash('sha256'),fringeHash=createHash('sha256'),previous=baseline&&samples.get(baseline);
 if(baseline)assert.ok(previous,'pass the original replay report for cell-by-cell comparison');
 let target=0,covered=0,removed=0,lower=0,upper=0;
 for(const [index,g] of grids.entries()){
  const before=previous?.[index],{nx,x0,y0,depth,fringe}=g;
  hash.update(depth);
  fringeHash.update(fringe);
  if(previous)assert.equal(before.depth.length,depth.length);
  for(let k=0;k<depth.length;k++){
   if(before){
    if(depth[k]<before.depth[k])stats.lostSamples++;
    if(depth[k]>before.depth[k])stats.gainedSamples++;
    if(fringe[k]&&fringe[k]!==before.fringe[k])stats.newFringeSamples++;
   }
   const d=clearance(g,x0+(k%nx+.5)*pitch,y0+(Math.floor(k/nx)+.5)*pitch);
   if(d>=p.allowance+halfDiagonal)lower+=-floor-p.allowance-g.possible[k]/10;
   if(d>=p.allowance-halfDiagonal)upper+=-floor-p.allowance-g.whole[k]/10;
   if(d<p.allowance-1e-9){assert.equal(depth[k],0);continue;}
   target++;
   if(depth[k]/10===-floor-p.allowance)covered++;
   removed+=depth[k];
  }
 }
 assert.equal(stats.lostSamples,0,'candidate leaves material previously removed');
 assert.equal(stats.newFringeSamples,0,'new full-depth involvement in stock');
 const cell=pitch*pitch;
 Object.assign(stats,{stockDigest:hash.digest('hex'),fringeDigest:fringeHash.digest('hex'),
  residualBoundsMM3:[lower*cell,upper*cell],targetMM2:target*cell,coveredMM2:covered*cell,
  residualMM2:(target-covered)*cell,coveragePct:100*covered/target,removedMM3:removed*cell/10,
  residualMM3:(target*(-floor-p.allowance)-removed/10)*cell});
 samples.set(stats,grids.map(({depth,fringe})=>({depth,fringe})));
}

export function replayRoughing14(fixture,result,baseline,api={gcode,motionPlan}){
 const {p,pockets}=fixture,r=p.diameter/2;
 for(const key of ['operation','tool','diameter','flute','reach','depth','step','feed','plunge','rpm','allowance','safe','meshTolerance','pathControl'])
  assert.equal(result.p[key],p[key],key);
 const grids=pockets.map(stock);
 const moves=[...commands(api.gcode(result,{postProcessor:'mach3'}),p)];
 const stats={pitchMM:pitch,sampleRadiusMM:halfDiagonal,radialMinMM:Infinity,axialMinMM:Infinity,rapidBlocks:0,
  rapidChecks:0,maxLocalBiteMM:0,deepFringeMM2:0,firstCutFringeMM2:0,linkFringeMM2:0,newFringeSamples:0,
  submergedRapids:0,rapidRemovalMM3:0,entries:0,maxStepdownMM:0,cuttingLinks:0,arcs:0,blocks:moves.length,
  simulationMaxErrorMM:0,lostSamples:0,gainedSamples:0};
 stats.returnBlocks=0;
 stats.returnMaxBiteMM=0;
 comparePlan(moves,api.motionPlan(result),stats,result);
 let firstCut=false;
 for(const m of moves){
  const {a,b,rapid}=m,vertical=a[0]===b[0]&&a[1]===b[1];
  if(rapid){
   stats.rapidBlocks++;
   assert.ok(vertical||a[2]===b[2],'combined XYZ rapid');
   // A pure withdrawal sweeps only the column occupied at its start.
   if(Math.min(a[2],b[2])>=0||vertical&&b[2]>a[2])continue;
   stats.submergedRapids++;
  }else{
   assert.ok(b[2]===-2.5||b[2]===-4.5,'unexpected depth');
   assert.ok(vertical?b[2]<a[2]:b[2]===a[2],'expected vertical entry or planar cut');
   assert.equal(m.feed,vertical?p.plunge:p.feed);
   if(vertical)stats.entries++;
   if(m.link)stats.cuttingLinks++;
   if(m.center)stats.arcs++;
  }
  const grid=grids.find(g=>clearance(g,b[0],b[1])>0);
  assert.ok(grid,'tool outside selected floor');
  const radial=wallBound(grid,m)-r;
  assert.ok(radial>=p.allowance-1e-9,'protected wall/island at '+JSON.stringify({a,b,radial}));
  if(!rapid){
   stats.radialMinMM=Math.min(stats.radialMinMM,radial);
   stats.axialMinMM=Math.min(stats.axialMinMM,b[2]-floor);
   assert.ok(stats.axialMinMM>=p.allowance);
  }
  // Contour fitting can leave a different fringe on successive levels.
  // Preserve the location and operation type of every full-depth sample
  // for comparison. The stepdown check below concerns vertical entries.
  const bite=sweep(grid,m,r,stats,m.link?3:firstCut?2:1);
  if(m.levelReturn){
   stats.returnBlocks++;
   stats.returnMaxBiteMM=Math.max(stats.returnMaxBiteMM,bite);
  }
  if(vertical&&!rapid){
   stats.maxStepdownMM=Math.max(stats.maxStepdownMM,bite);
   assert.ok(bite<=p.depth,'entry exceeds programmed depth '+JSON.stringify({a,b,bite}));
  }
  firstCut=vertical&&!rapid;
 }
 coverage(grids,p,stats,baseline);
 return stats;
}
