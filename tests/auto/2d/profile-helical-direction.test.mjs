// @ts-check
import assert from 'node:assert/strict';
import test from 'node:test';
import {generate,gcode} from '../../../src/cam/engine.js';
import {readDXF,prepareDXFDrawing,dxfStockModel} from '../../../src/importers/dxf.js';
import {motionPlan} from '../../../src/simulation/simulation.js';
import {validatedPathArcs} from '../../../src/cam/arc-motion.js';

import {getPostProcessor,postProcessors} from '../../../src/postprocessors/post-processors.js';
import {createProgram,programGcodeLines,toolFilePrograms} from '../../../src/postprocessors/program.js';
import {seedDefaultPosts,listProfiles,saveProfile} from '../../../src/postprocessors/custom-profiles.js';

const db=new Map();
const storage={getItem:key=>db.get(key)??null,setItem:(key,value)=>db.set(key,value)};
seedDefaultPosts(storage);
const examples=listProfiles(storage).slice(2);
const block={size:[100,100,5],triangles:[[0,0,0,100,0,0,100,100,0],[0,0,0,100,100,0,0,100,0],
 [0,0,-5,100,0,-5,100,100,-5],[0,0,-5,100,100,-5,0,100,-5]]};
const circle={circle:{center:[50,50],radius:20},z:0,points:[[70,50],[50,70],[30,50],[50,30]]};
const params={operation:'profile2d',areaMode:'cad-profile',cadProfile:circle,silhouetteSide:'outside',tool:'flat',
 diameter:4,flute:15,reach:40,step:1,resolution:.5,meshMode:'adaptive',meshTolerance:.05,feed:1200,plunge:300,rpm:15000,
 safe:10,depth:2,allowance:0,marginX:10,marginY:10,top:0,bottomMargin:0,direction:'x',profileWidth:0,profileTabs:false,
 originRef:'custom',originX:50,originY:50,originAxis:'x+',originZ:'stock-top',limitTopRef:'stock-top',limitBottomRef:'model-bottom',
 profilePassMode:'continuous',profileRampStep:.5,profileRampAngle:2,profileRampFeed:720,profileFinishTurns:1};
const contour=(values={},context={})=>generate(block,{...params,...values},undefined,context);
const lines=(r,postProcessor='mach3')=>gcode(r,{postProcessor}).split('\n');
function arcs(code){
 let feed=0;
 return code.filter(line=>{
  const f=line.match(/ F([\d.]+)/);
  if(f)feed=Number(f[1]);
  return /^G0?[23] /.test(line)&&/ Z-/.test(line)&&feed===720;
 });
}

test('Ten authored turns, two arcs per turn, no retracing or depth drift, and an independent final lap',()=>{
 const r=contour({profileDirection:'auto'});
 const ramp=arcs(lines(r));
 assert.equal(ramp.length,20);
 for(const [i,line] of ramp.entries()){
  assert.match(line,/^G3 /);
  assert.equal(Number(line.match(/ Z(-[.\d]+)/)[1]),-(i+1)/4);
 }
 assert.equal(validatedPathArcs(r,0,r.origin).length,20);
 assert.equal(validatedPathArcs(r,1,r.origin).length,4);
 const moves=motionPlan(r).segments;
 assert.equal(moves.filter(s=>s.kind==='cut'&&s.a[2]===-5&&s.b[2]===-5).length>0,true);
});
test('Cut direction follows side and spindle on the ramp and finish',()=>{
 for(const side of ['outside','inside'])for(const direction of ['climb','conventional'])for(const spindle of ['cw','ccw']){
  const r=contour({profileDirection:direction,silhouetteSide:side},{profileSpindle:spindle});
  const clockwise=((side==='outside')===(direction==='climb'))===(spindle==='cw');
  for(const row of r.pathArcs){
   assert.ok(row.length>0);
   assert.ok(row.every(a=>a.clockwise===clockwise));
  }
  if(spindle==='ccw')assert.throws(()=>gcode(r),/spindle/i);
 }
});

test('Segment fallback, tamper protection, and fixture clearance on both representations',()=>{
 for(const delta of [{},{profileDirection:'auto',rotaryAngle:90,originZ:'bottom'}]){
  const r=contour(delta);
  assert.equal(r.pathArcs[0].length,0);
  if(delta.rotaryAngle===undefined)assert.equal(arcs(lines(r)).length,0);
  else assert.throws(()=>gcode(r),/3\+1/);
 }
 assert.throws(()=>contour({profileDirection:'auto',meshTolerance:.003}),/0,005/);
 const fixture={id:'clamp',type:'cylinder',name:'Clamp',diameter:4,x:10,y:10,z:-2,height:4,clearance:0};
 const p={profileDirection:'auto',shankDiameter:4};
 const r=contour(p,{fixtures:[fixture]});
 assert.ok(r.fixtureReport.linearCheckedSegments>0&&r.fixtureReport.checkedSegments>0);
 assert.throws(()=>contour(p,{fixtures:[{...fixture,x:72,y:50}]}),/fixadores impedem todas as cadeias/);
 assert.equal(arcs(lines(r,'ddcs41')).length,0);
 assert.doesNotMatch(gcode(r,{linearArcs:true}),/^G[23] /m);
 assert.match(gcode(r),/^G3 .*Z-0\.250/m);
 r.paths[0][1][0]+=.2;
 assert.throws(()=>gcode(r),/helicoidal/i);
});
test('DXF full-turn endpoints stay on the seam across half-micron rounding boundaries',()=>{
 const drawing=readDXF([0,'SECTION',2,'ENTITIES',0,'CIRCLE',10,20,20,20,40,20,0,'ENDSEC',0,'EOF',''].join('\n'));
 const model=dxfStockModel(prepareDXFDrawing(drawing,{unit:'mm',thickness:5,name:'circle.dxf'}));
 const p={...params,areaMode:'dxf-profile',dxfProfileIds:[0],profileDirection:'auto',originX:0,originY:-30.0005};
 delete p.cadProfile;
 const result=generate(model,p);
 assert.equal(result.pathArcs[0].length,20);
 assert.deepEqual(result.paths[0].at(-1),result.paths[1][0]);
 const cuts=motionPlan(result).segments.filter(s=>s.a[2]<0&&s.b[2]===10);
 assert.equal(cuts.length,1);
});

test('Only explicit direction changes traversal, with one independent finishing feed and safe legacy fallback',()=>{
 for(const profileDirection of ['climb','conventional']){
  const result=contour({profileDirection,rpm:4000});
  assert.match(gcode(result),profileDirection==='climb'?/^G2 .* F720/m:/^G3 .* F720/m);
  assert.match(gcode(result),/^G[23] .* F1200/m);
  assert.throws(()=>contour({profileDirection,leads:{enabled:true,reverse:true}}));
 }
 const legacy=contour();
 assert.ok(legacy.paths[0].length>3000);
 assert.equal(legacy.pathArcs[0].length,0);
 assert.equal(legacy.profile2d.spindle,undefined);
});
test('A spindle mismatch later in a program blocks even its first output line',()=>{
 const operations=['cw','ccw'].map((profileSpindle,i)=>{
  const result=contour({profileDirection:'climb'},{profileSpindle});
  return {id:i+1,name:'Direction',toolNumber:1,parameters:result.p,result};
 });
 const program=createProgram(operations);
 assert.throws(()=>programGcodeLines(program,{postProcessor:'mach3'}).next(),/spindle/);
});
for(const profile of examples){
 const name=profile.manufacturer;
 const options={postProcessor:profile.id,toolNumber:1};
 test(name+' is an editable user profile with ten full turns and a flat final lap',()=>{
  assert.ok(!postProcessors.some(p=>p.id===profile.id));
  const post=getPostProcessor(profile.id);
  assert.equal(post.custom,true);
  assert.equal(post.extension,'NC');
  const result=contour({profileDirection:'climb'});
  assert.equal(profile.exact,false);
  assert.equal(profile.templates.exact,'');
  assert.throws(()=>gcode(contour({profileDirection:'climb',pathControl:'exact'}),options),/exat|exact/i);
  const nc=gcode(result,options);
  assert.doesNotMatch(nc,/\bG61\b/);
  assert.match(nc,/^%\nO1001\nG21\nG90 G17\nG80 G49 G40\n/);
  assert.match(nc,/G54\n.*\nG94\nG64\nG0 Z10\.000\nG0 X22\.004 Y0\.000\nG0 Z2\.000\nS15000\nM3\nG1 Z0\.000 F300/);
  assert.doesNotMatch(nc,/\b(?:M0?6|M0?8|G43)\b/);
  const turns=nc.split('\n').filter(l=>l.includes(' I'));
  assert.equal(turns.length,11);
  for(const [i,line] of turns.entries()){
   assert.equal(line,(i===0||i===10?'G2 ':'')+'X22.004 Y0.000 Z-'+Math.min((i+1)/2,5).toFixed(3)+
    ' I-22.004000 J0.000000 F'+(i===10?'1200':'720')+'.000');
  }
  const inch=gcode(result,{...options,outputUnit:'in'});
  assert.match(inch,/^G20$/m);
  assert.match(inch,/G2 X0\.86629921 .* Z-0\.01968503 I-0\.866299213/);
  const program=createProgram([1,2,1].map((n,i)=>({id:i+1,name:'Pass',toolNumber:n,parameters:result.p,result})));
  const groups=toolFilePrograms(program,post);
  assert.deepEqual(groups.map(g=>g.operations[0].toolNumber),[1,2,1]);
  for(const group of groups){
   const text=[...programGcodeLines(group,options)].join('\n');
   assert.doesNotMatch(text,/\b(?:M0?6|G43)\b/);
   assert.match(text,/G0 Z10\.000\nM05\nM30\n%$/);
  }
 });
 test(name+' reference with a 12 mm end mill, 0.7 mm maximum pitch and G54 at the stock top',()=>{
  const sample=saveProfile({...profile,programNumber:5000,coolantMode:'flood'},undefined,storage);
  const model={...block,size:[100,100,20],triangles:block.triangles.map(t=>t.map(v=>v===-5?-20:v))};
  const result=generate(model,{...params,diameter:12,flute:30,rpm:4000,profileRampStep:.7,profileDirection:'auto',
   profileRampFeed:1000,feed:1000,cadProfile:{...circle,circle:{center:[50,50],radius:40},points:[[90,50],[50,90],[10,50],[50,10]]}});
  const nc=gcode(result,{...options,postProcessor:sample.id});
  assert.match(nc,/^%\nO5000\nG21\nG90 G17\nG80 G49 G40/);
  assert.match(nc,/G0 X46\.004 Y0\.000\nG0 Z2\.000\nS4000\nM3\nM8\nG1 Z0\.000 F300/);
  assert.match(nc,/G0 Z10\.000\nM09\nM05\nM30\n%$/);
  let x=46.004,z=0,revolutions=0,finish=0;
  const cuts=nc.split('\n').filter(line=>line.includes(' I'));
  assert.match(cuts[0],/^G3 /);
  for(const line of cuts){
   const m=line.match(/^(?:G3 )?X(-?[\d.]+) Y0.000 Z(-[\d.]+) I(-?[\d.]+) J0.000000 F1000.000$/);
   assert.ok(m);
   const end=Number(m[1]),depth=Number(m[2]);
   assert.equal(Number(m[3]),-x);
   assert.equal(Math.abs(end),46.004);
   if(depth===z){
    assert.equal(z,-20);
    assert.equal(end,x);
    finish++;
   }else{
    const turns=end===x?1:.5;
    assert.ok(depth<z&&z-depth<=.7*turns+.000001);
    revolutions+=turns;
   }
   x=end;z=depth;
  }
  assert.deepEqual([revolutions,finish,z],[29,1,-20]);
 });
 test(name+' changes in spindle direction require recalculation and a non-helical copy uses the G1 row',()=>{
  const edited=saveProfile({...profile,spindle:'ccw'},undefined,storage);
  const p={profileDirection:'climb'};
  assert.throws(()=>gcode(contour(p),{...options,postProcessor:edited.id}),/spindle/);
  const result=contour(p,{profileSpindle:'ccw'});
  assert.match(gcode(result,{...options,postProcessor:edited.id}),/M4\nG1 .*\nG3 /);
  const linear=saveProfile({...edited,helical:false},undefined,storage);
  const text=gcode(result,{...options,postProcessor:linear.id});
  assert.doesNotMatch(text,/^G3 .* F720/m);
  assert.match(text,/^G3 .* F1200/m);
  const helical=motionPost=>motionPlan({...result,motionPost}).segments.some(s=>s.arc&&s.b[2]<s.a[2]);
  assert.ok(helical(edited.id));
  assert.ok(!helical(linear.id));
 });
}
