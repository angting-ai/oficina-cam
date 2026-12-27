import assert from 'node:assert/strict';
import test from 'node:test';
import {generate,gcode,fromWork,validatedHybridStops} from '../../../src/cam/engine.js';
import {motionPlan,sweptHeight} from '../../../src/simulation/simulation.js';
import {open39Case} from '../../helpers/open39-cases.mjs';
import {ncMotionRecords} from '../../helpers/nc-test-parser.mjs';

const run=({model,p,options})=>generate(model,p,undefined,options);

// Inspect actual modal NC endpoints after G54 translation and rotation.
// Only a horizontal feed at the requested plane can clean an opening.
function checkMouths(result,ends,axis=0){
 const {origin,p,adaptive3d}=result,r=p.diameter/2;
 const {start,moves}=ncMotionRecords(gcode(result).split(/\r?\n/));
 let a=fromWork(start,origin);
 const active=adaptive3d.levels.filter(q=>q.kind==='main'&&q.pathCount);
 const rows=active.map(()=>[]);
 for(const [mode,x,y,z] of moves){
  const b=fromWork([x,y,z],origin);
  assert.ok(b[2]>=-3+p.allowance-1e-9);
  if(b[2]<0){
   assert.ok(Math.min(b[1-axis]-6,14-b[1-axis])>=r+p.allowance-1e-9);
   if(ends.length===1)assert.ok(b[axis]<=30-r-p.allowance+1e-9);
  }
  if(mode==='G1'&&Math.abs(a[2]-b[2])<1e-9){
   const j=active.findIndex(q=>Math.abs(b[2]-q.z)<1e-9);
   if(j>=0)rows[j].push([a,b]);
  }
  a=b;
 }
 assert.equal(active.length,2);
 for(const [i,level] of active.entries()){
  assert.equal(level.openEndsCovered,true);
  assert.equal(level.unresolved??0,0);
  for(const edge of ends)for(let k=0;k<=160;k++){
   const v=6+p.allowance+(8-2*p.allowance)*k/160;
   const [x,y]=axis?[v,edge]:[edge,v];
   assert.ok(rows[i].some(([a,b])=>sweptHeight(x,y,a,b,r+p.meshTolerance,false)<0),
    'uncut mouth at '+[x,y,level.z]);
  }
 }
}

for(const mode of ['3d-regular','3d-pure','3d-trochoidal','3d-auto'])for(const id of ['both','one']){
 test('#39 '+mode+' covers '+id+' open outlet(s) on both NC planes',()=>{
  const f=open39Case(id,mode),result=run(f);
  checkMouths(result,id==='both'?[0,30]:[0]);
  const {paths,p,adaptive3d:stats}=result;
  assert.ok(result.pathRampEnds.every(n=>n===0));
  if(p.adaptiveEngagement){
   assert.equal(validatedHybridStops(result),result.pathExactStops);
   if(p.adaptiveStrategy)assert.ok(stats.trochoidal.cycles>0);
  }else{
   assert.equal(paths.length,2);
   assert.deepEqual(paths[0].map(q=>q.slice(0,2)),paths[1].map(q=>q.slice(0,2)));
   for(const row of paths){
    assert.ok(row[0][0]<-p.diameter/2);
    // Only the final two finishing strokes revisit the full length.
    for(let i=1;i<row.length-3;i++)assert.ok(Math.abs(row[i][0]-row[i-1][0])<=p.adaptiveLoad+1e-8);
   }
  }
  for(const {a,b,kind} of motionPlan(result).segments){
   if(kind==='rapid'&&b[2]<0&&a[2]>b[2]&&a[2]>=0){
    // The first landing in virgin stock has to be entirely in air.
    assert.ok(b[0]<-p.diameter/2||id==='both'&&b[0]>30+p.diameter/2);
    break;
   }
  }
 });
}

test('#39 a turned Y channel retains its banks under translated G54 and fine levels',()=>{
 const f=open39Case('both','3d-regular');
 f.model={size:[20,30,10],triangles:f.model.triangles.map(t=>[0,3,6].flatMap(k=>[20-t[k+1],t[k],t[k+2]]))};
 Object.assign(f.p,{meshMode:'fixed',originRef:'custom',originX:.1234,originY:-.2345,originAxis:'y-',adaptiveFineStep:.5});
 const r=run(f);
 checkMouths(r,[0,30],1);
 assert.equal(r.paths.length,2);
});

test('#39 blocked, incomplete and disjoint floors keep conventional and controlled contours',()=>{
 for(const id of ['missing','margin','boss','clamp','closed','multi','irregular']){
  const r=run(open39Case(id,'3d-regular'));
  assert.ok(r.adaptive3d.levels.every(level=>level.openEndsCovered===undefined),id);
  assert.ok(r.pathRampEnds.some(n=>n>0),id);
 }
 const r=run(open39Case('missing','3d-pure'));
 assert.ok(r.pathRampEnds.some(n=>n>0));
 assert.ok(r.paths.every(row=>row.every(([x])=>x>=2.2&&x<=27.8)));
});

test('#39 a rejected opening retries with the original uncut stock',()=>{
 const f=open39Case('both','3d-pure'),missing=open39Case('missing','3d-pure');
 for(const {p,model} of [f,missing]){
  Object.assign(p,{meshTolerance:.005,depth:3,adaptiveMotion:'exact'});
  model.size[0]=8;
  for(const t of model.triangles)for(const k of [0,3,6])if(t[k]===30)t[k]=8;
 }
 const retry=run(f),closed=run(missing);
 assert.ok(retry.pathRampEnds.some(n=>n>0));
 assert.deepEqual(retry.paths,closed.paths);
 assert.deepEqual(retry.pathRetractHeights,closed.pathRetractHeights);
});
