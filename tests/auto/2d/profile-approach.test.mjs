// @ts-check
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {assemblyCamModel} from '../../../src/assembly/assembly-cam.js';
import {demoFaces} from '../../../src/cam/2d/area.js';
import {drawingContourLines} from '../../../src/cam/2d/profile-lines.js';
import {fromWork,generate,gcode,gcodeLines,rotateModel} from '../../../src/cam/engine.js';
import {createIndexedGeometry,indexedDefaults,sweptRadius} from '../../../src/cam/rotary/rotary-geometry.js';
import {dxfStockModel,prepareDXFDrawing,readDXF} from '../../../src/importers/dxf.js';
import {createRotaryProgram} from '../../../src/cam/rotary/rotary-nc.js';
import {createProgram,requiresToolChange} from '../../../src/postprocessors/program.js';
import {motionPlan} from '../../../src/simulation/simulation.js';
import {ncDuration,ncMotionRecords} from '../../helpers/nc-test-parser.mjs';

const block={size:[40,30,5],triangles:[[0,0,0,40,0,0,40,30,0],[0,0,0,40,30,0,0,30,0],
 [0,0,-5,40,0,-5,40,30,-5],[0,0,-5,40,30,-5,0,30,-5]]};
const base={operation:'profile2d',areaMode:'silhouette',silhouetteSide:'outside',tool:'flat',diameter:4,flute:15,reach:40,
 shankDiameter:4,step:1,resolution:.4,meshMode:'adaptive',meshTolerance:.05,feed:1000,plunge:300,rpm:15000,safe:10,depth:2,
 allowance:0,marginX:10,marginY:10,top:0,bottomMargin:0,direction:'x',profileWidth:0,profileRampAngle:3,profilePassMode:'multiple',
 originRef:'stock',originPoint:0,originAxis:'x+',originZ:'stock-top',limitTopRef:'stock-top',limitBottomRef:'model-bottom'};
const continuous={profilePassMode:'continuous',profileRampFeed:720,profileRampStep:.5,profileFinishTurns:2};
const leads={enabled:true,entry:{x:18,y:0,kind:'edge',mode:'required'},in:{radius:1,length:.5}};
const plan=patch=>generate(block,{...base,...patch},undefined,{verticalProfileAuthorized:true});
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-7,a+' vs '+b);

function check(r,expected,baseline,indexed=null){
 const {segments,duration}=motionPlan(r);
 // Ordered XYZ in microns, captured from the pre-change motion plans below the physical stock surface.
 const xyz=segments.filter(s=>s.kind==='cut'&&s.b[2]<r.p.top).map(s=>s.b.map(v=>Math.round(v*1000)));
 const digest=createHash('sha256').update(JSON.stringify(xyz)).digest('hex');
 assert.equal(digest,baseline);
 const entries=r.paths.map((row,i)=>i).filter(i=>!r.pathContinuations[i]);
 assert.ok(entries.length);
 for(const i of entries){
  near(r.pathEntryHeights[i],expected);
  const first=segments.find(s=>s.pathIndex===i&&s.kind!=='rapid');
  near(first.a[2],expected);
  if(expected>r.paths[i][0][2]+.0005){
   assert.equal(first.kind,'plunge');
   assert.equal(first.feed,r.p.plunge);
   assert.deepEqual(first.a.slice(0,2),first.b.slice(0,2));
   near(first.b[2],r.paths[i][0][2]);
  }
 }
 assert.equal(segments.filter(s=>s.kind==='rapid'&&s.b[2]<s.a[2]).length,expected<r.p.safe?entries.length:0);
 for(const postProcessor of indexed?['mach3']:['mach3','grbl']){
  const lines=indexed??gcode(r,{postProcessor}).split('\n');
  const {moves}=ncMotionRecords(lines);
  assert.equal(moves.length,segments.length);
  near(ncDuration(lines),duration);
  for(const [i,[mode,x,y,z,feed]] of moves.entries()){
   const s=segments[i];
   assert.equal(mode,s.kind==='rapid'?'G0':'G1');
   assert.equal(feed,s.feed);
   fromWork([x,y,z],r.origin).forEach((v,k)=>near(v,s.b[k]));
  }
 }
}

test('multiple depths and radial passes, with tabs',()=>{
 check(plan({profileWidth:1,profileTabs:true,profileTabPosition:'manual',profileTabPoints:[[20,0]]}),2,
  '5e13c3e0528e5786d101640a323cb5265865d311a93f74b42a4490ae63d54eaa');
});
test('single depth, fractional G54 and upper limit below the stock',()=>{
 check(plan({profilePassMode:'single',top:.3001,originZ:'custom',originZValue:.4567,limitTopRef:'model-top'}),2.3007,
  '3f71de39cb3b4ff6221fc8fa232d4dc3cfb0585a129707174593e4e7e3135d0b');
});
test('continuous ramp and low safe plane',()=>{
 check(plan({...continuous,safe:1.25}),1.25,
  'b7fe5786910523cf78a87a63790f6bc61b4a2b015e526bbc28fc195a7a4e5ca3');
});
test('continuous ramp with a horizontal lead',()=>{
 check(plan({...continuous,leads}),2,
  'e7da68d98aa39ad3a83891b4e31a3e1abe28de73083d7d532e9f2c3579e26548');
});
test('lead starting higher than the usual approach',()=>{
 check(plan({leads:{...leads,in:{...leads.in,vertical:3}}}),3.002,
  'c08eaa0d62be5723883a6d261e59112b5378d0a017b5eb03300fc4b569b4b564');
});
test('vertical entry',()=>{
 check(plan({profilePassMode:'vertical',silhouetteSide:'inside'}),2,
  'dbd834bdf5e8d84a9ee37419ddef30693b6d2d2627a62c4b2c338e6b1832ca41');
});
test('open lines, independent depths and lateral lead',()=>{
 const raw=readFileSync(new URL('../../fixtures/trace.dxf',import.meta.url),'utf8');
 const model=dxfStockModel(prepareDXFDrawing(readDXF(raw),{unit:'mm',thickness:3,name:'trace.dxf'}));
 const line=drawingContourLines(model.dxf).find(l=>l.a[0]===2&&l.a[1]===0);
 const p={...base,areaMode:'model-lines',profileLines:[line],profileLineSide:'left',profileRampAngle:8,depth:.5,
  limitBottomRef:'stock-bottom',limitBottomOffset:1};
 const open=generate(model,p);
 const slope=Math.tan(8*Math.PI/180);
 for(let i=0;i<4;i++){
  const start=i?-i*.5:.002;
  const end=-(i+1)*.5;
  const landing=[2+(start-end)/slope,2,end];
  assert.deepEqual(open.paths[2*i],[[2,2,start],landing]);
  assert.deepEqual(open.paths[2*i+1],[landing,[22,2,end],[2,2,end]]);
 }
 check(open,2,
  '914b7371d3b4337922ce44c3ddf3013ec6befa4dcf903d0f2c237a532dacfca2');
 // This lead already fed down from the safe plane. Never lower that rapid.
 check(generate(model,{...p,leads:{enabled:true,in:{radius:1,length:.5}}}),10,
  '38fdcc98f41449e36f65b8fe6977cacc5fed8b8243f72e5f2c7b9f2c89af240e');
});
test('a certified side-entry tool still feeds down from the safe plane',()=>{
 const drawing=[0,'SECTION',2,'ENTITIES',0,'LINE',10,0,20,30,11,80,21,30,0,'LINE',10,0,20,0,11,80,21,60,0,'ENDSEC',0,'EOF',''];
 const model=dxfStockModel(prepareDXFDrawing(readDXF(drawing.join('\n')),{unit:'mm',thickness:18,name:'slot.dxf'}));
 const p={...base,areaMode:'model-lines',profilePassMode:'single',profileLineSide:'center',profileLines:[drawingContourLines(model.dxf)[0]],
  marginX:0,marginY:0,tool:'dovetail',diameter:12,dovetailAngle:14,neckDiameter:6,neckLength:4,flute:8,shankDiameter:8,
  limitBottomRef:'stock-top',limitBottomOffset:-6};
 const r=generate(model,p);
 assert.deepEqual(r.paths,[[[-8,30,-6],[88,30,-6]]]);
 const {segments}=motionPlan(r);
 assert.deepEqual(segments[0].a,[-8,30,10]);
 assert.equal(segments[0].kind,'plunge');
 for(const postProcessor of ['mach3','grbl','estlcam']){
  const {moves}=ncMotionRecords(gcode(r,{postProcessor}).split('\n'));
  assert.deepEqual(moves[0],['G1',-8,30,-6,300]);
 }
});

test('assembly with two instances',()=>{
 const model=assemblyCamModel({size:[96,44,5],selectedId:'i1',sources:[{id:'s1',name:'Part',model:block}],
  instances:[3,48].map((x,i)=>({id:'i'+(i+1),name:'Part '+i,sourceId:'s1',rotation:[0,0,0],position:[x,3,0]}))});
 check(generate(model,{...base,marginX:0,marginY:0,assemblyIds:['i1','i2']}),2,
  'cc1ecbcb467121f14fa77d5e556d52a9665d4bdf61a4682df8a8a4f078b3ea67');
});
test('indexed setup with displaced rotary axis',()=>{
 const source=demoFaces();
 const config={...indexedDefaults(source),length:50,width:40,height:24,offsetY:1.5,offsetZ:-2,clearance:5};
 const geo=createIndexedGeometry(source,[0,0,0],config,rotateModel);
 const p=geo.parameters({...base,rotaryAngle:90,silhouetteSide:'inside',flute:45,reach:60});
 const result=generate(geo.pose(90).model,p);
 const entry={id:1,name:'Profile',angle:90,toolNumber:1,parameters:p,result};
 const program=createRotaryProgram([entry],{...config,sweepRadius:sweptRadius(config),postProcessor:'mach3'},
  {createProgram,requiresToolChange,gcodeLines});
 check(result,p.top+2,
  'ed56df0438f01ecb73c32c1636d9fd7fc9169546aada2d3a178852dd4d176785',[...program.lines()]);
});
