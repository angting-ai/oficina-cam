import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import initializeOCCT from 'occt-import-js';
import {convertCADMesh,encodeSTEPSource,CAD_TOLERANCE_MM} from '../../../src/importers/model-import.js';
import {stepProfilesForModel} from '../../../src/importers/step-profiles.js';
import {modelContourLines} from '../../../src/cam/2d/model-lines.js';
import {profileLineSources} from '../../../src/ui/profile-line-ui.js';
import {generate,gcode} from '../../../src/cam/engine.js';
import {defaultVBits} from '../../../src/tools/tool-library.js';
import {motionPlan,Simulation} from '../../../src/simulation/simulation.js';
import {defaultMachineProfile} from '../../../src/machines/machine-profile.js';
import {ncMotionRecords} from '../../helpers/nc-test-parser.mjs';

// Single solids exported from FreeCAD. The plate has two cylindrical through
// holes. The second part has a 4 mm deep pocket and a flush, rounded island.
const occt=await initializeOCCT();
const tool=defaultVBits().find(t=>t.vAngle===90);
const {name,id,notes,toolNumber,...shape}=tool;
const machine=defaultMachineProfile();
const params={...shape,operation:'chamfer',areaMode:'model-lines',silhouetteSide:'outside',profileLineSide:'left',
 libraryToolId:id,chamferMode:'sharp',chamferWidth:.5,chamferDepth:.5,chamferDimension:'width',
 chamferAutoChain:true,chamferAutoSide:true,chamferPasses:1,millDirection:'climb',chamferTipOffset:.2,blankConfirmed:true,meshTolerance:.01,
 allowance:0,originPoint:0,originAxis:'x+',originRef:'stock',originZ:'model-top',resolution:.5,
 depth:1,step:1,direction:'x',safe:6,top:0,limitTopRef:'model-top',limitBottomRef:'model-bottom',
 limitTopOffset:0,limitBottomOffset:0,marginX:0,marginY:0,bottomMargin:0,meshMode:'adaptive',pathControl:'continuous'};
function part(name){
 const bytes=readFileSync(new URL('../../fixtures/chamfer-'+name+'.step',import.meta.url));
 const {model,translationMM}=convertCADMesh(occt.ReadStepFile(bytes,{linearUnit:'millimeter',
  linearDeflectionType:'absolute_value',linearDeflection:CAD_TOLERANCE_MM,angularDeflection:.25}));
 const source={format:'step',step:encodeSTEPSource(Uint8Array.from(bytes).buffer,translationMM)};
 const options={source,original:model,includeArcs:true};
 const lines=modelContourLines(model,options).filter(e=>Math.abs(e.a[2])<1e-7);
 const profiles=stepProfilesForModel(source,model,model);
 function cut(profileLines,cadProfiles){
  return generate(model,{...params,profileLines,...(cadProfiles?{cadProfiles,areaMode:'cad-profile'}:{})},undefined,
   {machine,profileLineSources:profileLines?profileLineSources(model,options,profileLines):[]});
 }
 return {model,lines,profiles,cut};
}
const plate=part('plate');
const near=(actual,expected,tolerance=.002)=>assert.ok(Math.abs(actual-expected)<=tolerance,actual+' ≠ '+expected);

// Reconstruct all commanded moves from the validated rows in this unrotated
// setup. Independent chains must retract vertically before travelling at Z6.
function checkMotion(result){
 const {edges,offset,levels}=result.chamfer;
 near(offset,.25); // 0.05 mm flat tip radius + 0.2 mm axial offset at 45°.
 assert.deepEqual(levels,[-.7]);
 assert.equal(result.paths.length,2*edges.length);
 const round=q=>q.map(v=>Number(v.toFixed(3)));
 const safe=([x,y])=>round([x,y,6]);
 const start=safe(result.paths[0][0]),moves=[];
 for(let i=0;i<edges.length;i++){
  const ramp=result.paths[2*i],cut=result.paths[2*i+1];
  assert.ok(ramp[0][2]>0&&ramp.every((q,j)=>!j||q[2]<=ramp[j-1][2]));
  assert.deepEqual(ramp.at(-1),cut[0]);
  assert.ok(cut.every(q=>q[2]===-.7));
  if(edges[i].closed)assert.deepEqual(cut[0],cut.at(-1));
  if(i)moves.push(['G0',...safe(ramp[0]),3000]);
  for(const q of ramp)moves.push(['G1',...round(q),tool.plunge]);
  for(const q of cut.slice(1))moves.push(['G1',...round(q),tool.feed]);
  moves.push(['G0',...safe(cut.at(-1)),3000]);
 }
 const plan=motionPlan(result);
 assert.deepEqual(plan.start,start);
 assert.deepEqual(plan.segments.map(s=>[s.kind==='rapid'?'G0':'G1',...s.b,s.feed]),moves);
 const nc=gcode(result,{postProcessor:'mach3'});
 assert.deepEqual(ncMotionRecords(nc.split('\n')),{start,moves});
}

// Check chord midpoints too. Correct endpoints alone would accept a shortcut
// across a rounded corner. Length catches omitted or repeated sections.
function checkGeometry(result,i,distance,expectedLength){
 let length=0;
 for(const j of [2*i,2*i+1]){
  const row=result.paths[j];
  for(const [k,[x,y]] of row.entries()){
   near(distance(x,y),0);
   if(!k)continue;
   const [u,v]=row[k-1];
   near(distance((x+u)/2,(y+v)/2),0);
   if(j%2)length+=Math.hypot(x-u,y-v);
  }
 }
 near(length,expectedLength,.02);
}
const outer=(x,y)=>Math.hypot(Math.max(0,-x,x-131),Math.max(0,-y,y-60))-.25;

test('STEP plate • the two bores and four exterior edges retain their individual cuts in one operation',()=>{
 assert.deepEqual(plate.model.size,[131,60,30]);
 assert.equal(plate.lines.length,4);
 const holes=plate.profiles.filter(e=>e.circle&&e.z===0);
 const expected=[{center:[32.75,30],radius:10},{center:[98.25,30],radius:12}];
 for(const z of [0,-30]){
  const rims=plate.profiles.filter(e=>e.circle&&e.z===z).map(e=>e.circle);
  assert.deepEqual(rims.sort((a,b)=>a.radius-b.radius),expected);
 }
 const exterior=plate.cut(plate.lines),bores=plate.cut(undefined,holes),both=plate.cut(plate.lines,holes);
 assert.equal(exterior.chamfer.edges.length,1);
 assert.equal(bores.chamfer.edges.length,2);
 assert.deepEqual(both.chamfer.edges.map(e=>e.id).sort(),
  [...exterior.chamfer.edges,...bores.chamfer.edges].map(e=>e.id).sort());
 for(const [i,edge] of both.chamfer.edges.entries()){
  assert.ok(edge.closed);
  const solo=edge.circle?bores:exterior;
  const j=solo.chamfer.edges.findIndex(e=>e.id===edge.id);
  assert.ok(j>=0);
  assert.deepEqual(both.paths.slice(2*i,2*i+2),solo.paths.slice(2*j,2*j+2));
  if(edge.circle){
   assert.equal(edge.side,'inside');
   const {center:[cx,cy],radius}=edge.circle;
   checkGeometry(both,i,(x,y)=>Math.hypot(x-cx,y-cy)-(radius-.25),2*Math.PI*(radius-.25));
  }else{
   assert.equal(edge.side,'outside');
   assert.equal(edge.members.length,4);
   checkGeometry(both,i,outer,382+2*Math.PI*.25);
  }
 }
 checkMotion(both);
 const sim=new Simulation(both,{machine,quality:'finish'});
 assert.ok(sim.advance(sim.plan.duration,Infinity,Infinity));
 assert.equal(sim.kind,'done');
 const {dx,dy,nx,ny,heights}=sim.stock;
 near(heights[Math.floor(nx/2)],dy/2-.5);
 const row=Math.floor(ny/2),y=(row+.5)*dy;
 for(const {center:[cx,cy],radius} of expected){
  // Sample on the material side of the rim, halfway up the bevel.
  const col=Math.floor((cx+radius+.25)/dx),x=(col+.5)*dx;
  const residual=Math.hypot(x-cx,y-cy)-radius-.5;
  assert.ok(residual<0&&residual>-.5);
  near(heights[row*nx+col],residual);
 }
 assert.equal(heights[row*nx+Math.floor(nx/2)],0);
});

test('STEP plate • only the two adjacent edges engage, opposite edges transfer above the block',()=>{
 const vertical=x=>plate.lines.find(e=>e.a[0]===x&&e.b[0]===x);
 const bottom=plate.lines.find(e=>e.a[1]===0&&e.b[1]===0);
 const left=vertical(0),right=vertical(131);
 const pair=plate.cut([left,bottom]);
 assert.equal(pair.chamfer.edges.length,1);
 assert.equal(pair.chamfer.edges[0].closed,false);
 assert.deepEqual(pair.paths[1][0],[131,-.25,-.7]);
 assert.deepEqual(pair.paths[1].at(-1),[-.25,60,-.7]);
 checkGeometry(pair,0,outer,191+Math.PI*.25/2);
 checkMotion(pair);
 const opposite=plate.cut([left,right]);
 assert.deepEqual(opposite.chamfer.edges.map(e=>e.id).sort(),[left.id,right.id].sort());
 for(const [i,edge] of opposite.chamfer.edges.entries()){
  assert.equal(edge.closed,false);
  checkGeometry(opposite,i,x=>x-(edge.id===left.id?-.25:131.25),60);
 }
 checkMotion(opposite);
});

const pocket=part('rounded-pocket');
const inner=pocket.lines.filter(e=>e.a[0]>=10&&e.b[0]<=70);
// Distance to the rectangle of arc centers minus the compensated radius.
const wall=(x,y)=>Math.hypot(Math.max(0,Math.abs(x-40)-24),Math.max(0,Math.abs(y-30)-14))-5.75;
const island=(x,y)=>Math.hypot(Math.max(0,Math.abs(x-40)-8),Math.max(0,Math.abs(y-30)-4))-4.25;

test('STEP pocket • the inner wall and island follow their own tangent arcs, even with interleaved picks',()=>{
 const result=pocket.cut(inner.filter(e=>e.arc).concat(inner.filter(e=>!e.arc)));
 assert.equal(result.chamfer.edges.length,2);
 assert.deepEqual(result.chamfer.edges.map(e=>e.side).sort(),['inside','outside']);
 for(const [i,edge] of result.chamfer.edges.entries()){
  assert.ok(edge.closed);
  assert.equal(edge.members.length,8);
  assert.equal(edge.members.filter(m=>m.arc).length,4);
  if(edge.side==='inside')checkGeometry(result,i,wall,152+2*Math.PI*5.75);
  else checkGeometry(result,i,island,48+2*Math.PI*4.25);
 }
 checkMotion(result);
});

test('STEP pocket • the two selected walls stay engaged around one inner arc without completing the rim',()=>{
 const lowerLeft=inner.filter(e=>(e.a[0]===10&&e.b[0]===10)||(e.a[1]===10&&e.b[1]===10)||
  (e.arc?.center[0]===16&&e.arc.center[1]===16));
 const partial=pocket.cut(lowerLeft);
 assert.equal(partial.chamfer.edges.length,1);
 assert.equal(partial.chamfer.edges[0].closed,false);
 assert.equal(partial.chamfer.edges[0].members.length,3);
 assert.ok(partial.paths.flat().every(([x,y])=>x<=64&&y<=44));
 checkGeometry(partial,0,wall,76+Math.PI*5.75/2);
 checkMotion(partial);
});
