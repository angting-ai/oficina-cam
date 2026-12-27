import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import initializeOCCT from 'occt-import-js';
import {CAD_TOLERANCE_MM,convertCADMesh,encodeSTEPSource} from '../../../src/importers/model-import.js';
import {stepProfilesForModel} from '../../../src/importers/step-profiles.js';
import {modelContourLines} from '../../../src/cam/2d/model-lines.js';
import {chamferCADId,chamferEdges} from '../../../src/cam/2d/chamfer-geometry.js';
import {generateChamfer,previewChamfer} from '../../../src/cam/2d/chamfer.js';

const occt=await initializeOCCT();
const bytes=readFileSync(new URL('../../fixtures/p01.step',import.meta.url));
const {model,translationMM}=convertCADMesh(occt.ReadStepFile(bytes,{linearUnit:'millimeter',
 linearDeflectionType:'absolute_value',linearDeflection:CAD_TOLERANCE_MM,angularDeflection:.25}));
const source={format:'step',step:encodeSTEPSource(Uint8Array.from(bytes).buffer,translationMM)};
const lines=modelContourLines(model,{source,includeArcs:true});
const arc=lines.find(e=>e.a[2]===0&&e.arc?.center[0]===56&&e.arc.center[1]===19);
const pocket=stepProfilesForModel(source,model,model).find(e=>e.z===0&&!e.circle&&e.points.length>4);
const context={origin:{position:[0,0,0]},limits:{top:0,bottom:-5},job:{profileLineSources:lines}};
const base={operation:'chamfer',chamferAutoSide:true,chamferAutoChain:true,tool:'vbit',vAngle:90,
 diameter:6,tipDiameter:.2,flute:2.9,reach:20,feed:500,plunge:180,rpm:12000,top:0,safe:5,
 meshTolerance:.01,allowance:0,millDirection:'climb',chamferMode:'sharp',chamferWidth:.5,
 chamferDimension:'width',chamferTipOffset:.2,chamferPasses:1,blankConfirmed:true};
const single={...base,areaMode:'model-lines',profileLines:[arc]};
const wire={...base,areaMode:'cad-profile',cadProfile:pocket};
const cut=(p,stock=model)=>generateChamfer(stock,p,context,chamferEdges(stock,p,context));

test('STEP R6 pocket accepts the wire or just one arc without adding the tangent walls to the cut',()=>{
 const whole=cut(wire),one=cut(single);
 assert.equal(whole.chamfer.edges[0].side,'inside');
 assert.equal(one.chamfer.edges[0].side,'left');
 assert.deepEqual(cut({...single,chamferAutoSide:false,profileLineSide:'left'}).paths,one.paths);
 assert.deepEqual(cut({...single,chamferSides:[{id:arc.id,side:'left'}]}).paths,one.paths);
 assert.deepEqual(one.chamfer.edges[0].members.map(m=>m.id),[arc.id]);
 const preview=previewChamfer(model,single,context,chamferEdges(model,single,context));
 assert.equal(preview.error,undefined);
 assert.deepEqual(preview.chains[0].xy,one.paths[1].map(q=>q.slice(0,2)));
 for(const [x,y,z] of one.paths[1]){
  assert.ok(Math.abs(Math.hypot(x-56,y-19)-5.7)<.002);
  assert.ok(x>=55.994&&y<=19.006);
  assert.equal(z,-.7);
 }
});

test('STEP chord correction cannot authorize an inverted side, a floor, a sloped wall or another Z',()=>{
 const x=56+5.7*Math.SQRT1_2,y=19-5.7*Math.SQRT1_2;
 const floor=[x-.25,y-.25,-.4,x+.25,y-.25,-.4,x,y+.25,-.4];
 // Keep the actual endpoints of the first mesh chord and tilt the wall into the cutter.
 const next=model.triangles.flatMap(t=>[t.slice(0,3),t.slice(3,6),t.slice(6,9)])
  .filter(([u,v,z])=>z===0&&u>56&&v>13&&v<19&&Math.abs(Math.hypot(u-56,v-19)-6)<1e-7)
  .sort((a,b)=>a[0]-b[0])[0];
 const wall=[56,13,0,...next,56.3,13.5,-.5];
 for(const [p,id,side] of [[single,arc.id,'right'],[wire,chamferCADId(pocket),'outside']]){
  assert.throws(()=>cut({...p,chamferSides:[{id,side}]}),/Sem folga/);
  for(const obstacle of [floor,wall]){
   const stock={...model,triangles:[...model.triangles,obstacle]};
   assert.throws(()=>cut(p,stock),error=>/Sem folga/.test(error.message)&&error.chamferIds.includes(id));
  }
 }
 const lower=lines.find(e=>e.a[2]<-1&&e.arc);
 assert.throws(()=>cut({...single,profileLines:[arc,lower]}),/mesmo nível/);
});

test('an extra point on a straight wall cannot claim the STEP arc tolerance, even in a mixed wire',()=>{
 const outer=stepProfilesForModel(source,model,model).find(e=>e.z===0&&e.points.length===4);
 for(const [profile,index,q] of [[outer,1,[40,.02]],[pocket,pocket.points.length,[40,12.97]]]){
  const cadProfile=structuredClone(profile);
  cadProfile.points.splice(index,0,q);
  assert.throws(()=>cut({...wire,cadProfile}),/Sem folga/);
 }
});

test('a shifted sample on the R6 arc must still agree with the adjacent mesh chords',()=>{
 const cadProfile=structuredClone(pocket);
 const q=cadProfile.points.find(([x,y])=>x<24&&y<19&&Math.abs((24-x)-(19-y))<1e-7);
 q[0]-=.02*Math.SQRT1_2;q[1]-=.02*Math.SQRT1_2;
 assert.throws(()=>cut({...base,areaMode:'cad-profile',cadProfiles:[cadProfile]}),/Sem folga/);
});
