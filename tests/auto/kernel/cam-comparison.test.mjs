// @ts-check
import {readFileSync} from 'node:fs';
import {at,pitch,sweep} from '../../../benchmarks/reference/geometry.mjs';
import {ballContact} from '../../../benchmarks/reference/ball-contact.mjs';
import {markdown} from '../../../benchmarks/reference/report.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {referenceCase,calculateReference,postReference} from '../../helpers/cam-reference.mjs';
import {calculate,engine,snapshot} from '../../../benchmarks/reference/calculate.mjs';
import {measure,parametersFor} from '../../../benchmarks/reference/measure.mjs';
import {compare,failure,strictPolicy,verdict} from '../../../benchmarks/reference/rules.mjs';
import limits from '../../../benchmarks/reference/limits.json' with {type:'json'};
import published from '../../../benchmarks/reference/baseline.json' with {type:'json'};

const policy=strictPolicy(limits);
const api=await engine('.');
const face=await referenceCase('face'),plate=await referenceCase('p01');
const nc=input=>postReference(calculateReference(structuredClone(input)));
const facing=nc(face),program=nc(plate);
const run=(id,input,text)=>({operations:measure(id,input,text,policy.cases[id])});
const plane=run('face',face,facing),p01=run('p01',plate,program);
const checkFace=text=>compare('face',plane,run('face',face,text),policy);
const checkPlate=text=>compare('p01',p01,run('p01',plate,text),policy);
const close=(a,b)=>assert.ok(Math.abs(a-b)<1e-7,a+' vs '+b);

function row(result,group,key,state='failed',i=0){
 const match=result.operations[i]?.rows.find(r=>r.group===group&&r.key===key);
 assert.equal(match?.result,state,JSON.stringify(match??result.rows));
 if(state==='failed')assert.equal(result.result,state);
 return match;
}

test('one NC Z increment beyond the floor and one short of target',()=>{
 const deep=checkFace(facing.replaceAll('Z-1.500','Z-1.501'));
 close(row(deep,'safety','gouge').after,.001);
 close(row(deep,'safety','depth').location[2],-.001);
 close(row(deep,'cutting','axialMax').after,.501);
 const shallow=checkFace(facing.replaceAll('Z-1.500','Z-1.499'));
 close(row(shallow,'quality','height').after,.001);
 close(row(shallow,'quality','volume').after,74*76*.001);
 assert.equal(row(shallow,'quality','coverage').after,0);
});

test('P01 rapid and excessive vertical entry into fresh stock',()=>{
 const rapid=checkPlate(program.replace('G1 Z-2.000 F250.000','G0 Z-2.000 F250.000'));
 const contact=row(rapid,'safety','rapidContact');
 close(contact.after,2);
 assert.equal(contact.location[2],-2);
 const entry=checkPlate(program.replace('G1 Z-2.000 F250.000','G1 Z-2.001 F250.000\nG1 Z-2'));
 close(row(entry,'safety','vertical').after,.001);
 assert.equal(row(entry,'safety','vertical').location[2],-2.001);
});

function pocketLink(blocks){
 return program.replace('G1 Z-2.000 F250.000',[
  'G1 Z-2.000 F250.000','G1 X30 Y17',blocks,'G1 X23.195 Y16.150 Z-2'
 ].join('\n'));
}

test('wall contact between safe arc endpoints and on a helical entry',()=>{
 for(const end of ['',' Z-2.1']){
  const arc=checkPlate(pocketLink('G3 X32.002 Y17 I1.001 J0'+end));
  const wall=row(arc,'safety','wall');
  close(wall.after,.001);
  close(wall.location[1],15.999);
 }
});

test('diagonal ramp and linking segment below the pocket floor',()=>{
 const link=checkPlate(pocketLink('G1 X32 Y17 Z-4.001\nG1 X34 Y17 Z-4.001'));
 close(row(link,'safety','gouge').after,.001);
 close(row(link,'safety','depth').location[0],32);
});

test('shank and holder dimensions, clearance and missing geometry',()=>{
 const input=structuredClone(plate);
 const p=input.operations[0].parameters;
 Object.assign(p,{flute:3.998,reach:3.999,holderLength:10,shankDiameter:8,holderDiameter:20});
 const actual=run('p01',input,program);
 const report=compare('p01',actual,actual,policy);
 close(row(report,'safety','holder').after,.001);
 close(row(report,'safety','shank').after,.002);
 assert.equal(row(report,'safety','fixtures','not measured').before,null);
});

test('isolated residual and omitted region on the drilled plate',()=>{
 const omit=checkPlate(program.replace('G1 Z-11.700','G1 Z0'));
 const lost=row(omit,'quality','local residual','failed',1);
 close(lost.after,10);
 assert.ok(Math.hypot(lost.location[0]-10,lost.location[1]-10)<2.5);
 const spot=checkPlate(program.replace('G1 Z-11.700','G1 Z-11.494'));
 const area=row(spot,'quality','area','failed',1);
 assert.ok(area.after>0&&area.after<1,String(area.after));
});

test('one increment of ramp or helix descent is measured against the requested entry limit',()=>{
 const prefix=facing.slice(0,facing.indexOf('G1 Z0.000'));
 const rules=structuredClone(policy);
 rules.cases.face.operations[0].angle=.005;
 for(const [block,runLength] of [['G1 X21 Y20',1],['G3 X20 Y20 I1 J0',2*Math.PI]]){
  const text=prefix+['G91.1','G0 X20 Y20','G1 Z0 F300',block+' Z-0.001','G0 Z8.5','M30'].join('\n');
  const changed=run('face',face,text);
  const report=compare('face',changed,changed,rules);
  const hit=row(report,'cutting','angle');
  close(hit.after,Math.atan2(.001,runLength)*180/Math.PI);
  close(hit.location[2],1.499);
  close(row(report,'cutting','axialMax','same').after,.001);
 }
});

test('a safe 4% wait warns and 6% fails, independent of a gain elsewhere',()=>{
 const slow=ratio=>checkFace(facing.replace('M30','G4 P'+(ratio*plane.operations[0].metrics.seconds)+'\nM30'));
 const warning=row(slow(.04),'efficiency','seconds','worse');
 close(warning.percent,4);
 assert.equal(warning.warning,true);
 const loss=slow(.06);
 close(row(loss,'efficiency','seconds').percent,6);
 const gain=checkPlate(program.replace('G4 P3','G4 P2'));
 assert.equal(row(gain,'efficiency','seconds','better').delta,-1);
 assert.equal(verdict(['p01','face'],[gain,loss]),'failed');
});

test('same physical cut after splitting a line, changed point and NC hashes, stable repeat',()=>{
 const a=calculate('face',face,limits.cases.face,api);
 const b=calculate('face',face,limits.cases.face,api);
 assert.deepEqual(snapshot(a),snapshot(b));
 close(a.operations[0].metrics.seconds,published.cases.face.operations[0].metrics.seconds);
 const split=calculate('face',face,limits.cases.face,{...api,generate(...args){
  const result=api.generate(...args);
  result.paths[0].splice(1,0,[35,-2,1.5]);
  return result;
 }});
 const report=compare('face',a,split,policy);
 assert.ok(report.hashChanged&&report.operations[0].hashChanged);
 assert.equal(row(report,'cost','points','worse').delta,1);
 assert.equal(row(report,'quality','height','same').after,0);
 assert.equal(report.result,'same');
});

test('P01 wall film is within tolerance, bulk axial engagement still limited to one layer',()=>{
 const report=compare('p01',p01,p01,policy);
 assert.equal(row(report,'quality','height','same').after,0);
 close(row(report,'quality','filmThickness','same').after,.043500956);
 const film=row(report,'film','filmHeight','same');
 assert.equal(film.after,4);
 assert.deepEqual(film.location,[23.1875,13.0625,0]);
 close(row(report,'film','filmArea','same').after,70/64);
 close(row(report,'film','filmAxial','same').after,4);
 close(row(report,'film','filmWidth','same').after,.041156782);
 close(row(report,'cutting','axialMax','same').after,2);
 assert.equal(row(report,'safety','holder','not measured').after,null);
 const bulk=checkPlate(pocketLink('G1 X36 Y19 Z-4'));
 close(row(bulk,'cutting','axialMax').after,4);
 const overload=row(bulk,'cutting','local axial');
 close(overload.after,4);
 assert.ok(overload.location[0]>30);
});

test('unchanged known defects remain explicit and cannot be broadened',()=>{
 const proposed=structuredClone(limits);
 proposed.cases['3d'].operations[0].known.height=7;
 proposed.cases.face.height=10;
 proposed.timePercent=12;
 const strict=strictPolicy(proposed,limits);
 assert.equal(strict.cases['3d'].operations[0].known.height,.322644324);
 assert.equal(strict.timePercent,5);
 const revoked=structuredClone(limits);
 delete revoked.cases['3d'].operations[0].known;
 const run3d=published.cases['3d'];
 const sample={operations:[{...run3d.operations[0],nx:1,field:[.3]}]};
 const blocked=compare('3d',sample,sample,strictPolicy(proposed,revoked));
 assert.equal(row(blocked,'quality','height').afterViolation,'unregistered violation');
 const worse=run('face',face,facing.replaceAll('Z-1.500','Z-1.480'));
 assert.equal(row(compare('face',plane,worse,strict),'quality','height').limit,0);
 delete proposed.cases.heavy;
 assert.throws(()=>strictPolicy(proposed,limits),/Missing case heavy/);
});

test('errors, missing operation, incomplete NC and interrupted comparisons fail closed',()=>{
 const missing=compare('p01',p01,{operations:p01.operations.slice(0,1)},policy);
 assert.equal(missing.result,'failed');
 assert.equal(missing.rows[0].group,'integrity');
 assert.match(missing.rows[0].detail,/Missing operation p01/);
 for(const generate of [()=>({paths:[]}),()=>{throw Error('solver error');}]){
  let report;
  try{
   calculate('face',face,limits.cases.face,{...api,generate});
  }catch(error){
   report=failure('face',error);
  }
  assert.equal(report.result,'failed');
  assert.equal(report.rows[0].group,'integrity');
  assert.match(report.rows[0].detail,/Empty path operation 1|solver error/);
 }
 assert.throws(()=>checkFace(facing.slice(0,-4)),/Incomplete NC/);
 assert.equal(verdict(['face','p01'],[compare('face',plane,plane,policy)]),'failed');
 assert.throws(()=>calculate('face',face,limits.cases.face,{...api,gcode:()=>facing.replace('F300.000','F301')}),/mismatch line/);
 for(const mode of ['assembly','3+1','rotary'])assert.throws(()=>parametersFor('face',{...face,mode}),/XYZ only/);
});

test('inner silhouette contact smaller than a grid cell at the rightmost vertex',async()=>{
 const input=await referenceCase('2d'),text=nc(input);
 const prefix=text.slice(0,text.indexOf('G3 X'));
 const block='G0 Z9.543\nG0 X-47.876 Y-24.235\nG1 Z-0.456 F300\nG0 Z9.543\nM30';
 const sample=run('2d',input,prefix+block);
 const hit=row(compare('2d',sample,sample,policy),'safety','wall');
 close(hit.after,2-Math.hypot(1.9994,.0005));
 close(hit.location[0],47.9994);
});

test('a report keeps absolute defects and unmeasured checks separate from the delta',()=>{
 const item=compare('p01',p01,p01,policy);
 const entry=published.cases['3d'].operations[0];
 const run={operations:[{...entry,nx:1,field:[.3]}]};
 const known=compare('3d',run,run,policy);
 const summary=markdown({cases:[item,known],mode:'quick',result:item.result,ms:100});
 assert.match(summary,/height .*0.3226443 .*0.3226443 .*0 .*0.09 .*same, base known defect, known defect/);
 assert.match(summary,/holder .*not measured/);
 assert.match(summary,/drill/);
 assert.equal(item.result,'same');
});

test('CI gates the comparison, summarizes it even on failure and checks releases before builds',()=>{
 const read=name=>readFileSync(new URL('../../../.github/workflows/'+name+'.yml',import.meta.url),'utf8');
 const ci=read('ci'),nightly=read('nightly'),release=read('release').split('\n  build:')[0];
 assert.match(ci,/name: CI complete[\s\S]*needs: .*cam-reference/);
 assert.match(ci,/pull_request\.base\.sha \|\| github\.event\.before/);
 assert.match(ci,/HEAD\^2[\s\S]*git rev-parse HEAD\^1[\s\S]*steps.base.outputs.sha/);
 assert.match(ci,/\^0\+\$[\s\S]*Missing comparison base/);
 for(const job of [nightly,release]){
  assert.match(job,/baseline.json.*commit[\s\S]*git archive "\$sha"/);
  assert.ok(!job.includes(published.commit));
 }
 assert.match(ci,/npm run cam:quick -- cam-base/);
 for(const job of [ci.split('  cam-reference:')[1],nightly.split('  cam-reference:')[1],release]){
  assert.match(job,/persist-credentials: false/);
  assert.match(job,/npm run cam:(complete|release)[\s\S]*if: always\(\)[\s\S]*GITHUB_STEP_SUMMARY/);
 }
 assert.ok(release.indexOf('npm run cam:release')<release.indexOf('npm run desktop:prepare'));
});

test('continuous sphere contact on a real parallel approach, even between probes',async()=>{
 const input=await referenceCase('3d'),text=nc(input);
 const prefix=text.slice(0,text.indexOf('X72.872'));
 const block='G0 Z7\nG0 X36.5 Y39.5\nG1 Z-1.001 F200\nG0 Z7\nM30';
 const sample=run('3d',input,prefix+block);
 const report=compare('3d',sample,sample,policy);
 const hit=row(report,'safety','sphere');
 close(hit.after,.001);
 assert.deepEqual(hit.location,[36,39,0]);
});

function changed(id,input,params){
 return calculate(id,input,policy.cases[id],{...api,generate:(model,p,...rest)=>api.generate(model,{...p,...params},...rest)});
}

test('real facing step 1 fails only on time',()=>{
 const result=compare('face',plane,changed('face',face,{step:1}),policy);
 assert.ok(row(result,'efficiency','seconds').percent>5);
 assert.deepEqual(result.operations[0].rows.filter(r=>r.result==='failed').map(r=>r.key),['seconds']);
});

test('the same P01 program at opposite grid phases keeps quality and layer limits',()=>{
 const shifted={operations:measure('p01',plate,program,policy.cases.p01,undefined,[3*pitch/8,-3*pitch/8])};
 for(const [a,b] of [[p01,shifted],[shifted,p01]]){
  const result=compare('p01',a,b,policy);
  assert.equal(result.result,'same',JSON.stringify(result.operations.flatMap(op=>op.rows).filter(r=>r.result==='failed')));
  assert.ok(Math.abs(row(result,'quality','volume','same').delta)>20);
  assert.ok(Math.abs(row(result,'quality','area','same').delta)>5);
  assert.equal(row(result,'quality','filmThickness','same').delta,0);
  assert.equal(row(result,'cutting','axialMax','same').after,2);
 }
});

test('3D stepover and direction can move scallops, coarse cuts still fail',async()=>{
 const input=await referenceCase('3d');
 const replay=nc(input);
 const a=run('3d',input,replay);
 const offset=[-3*pitch/8,3*pitch/8];
 const shifted={operations:measure('3d',input,replay,policy.cases['3d'],undefined,offset)};
 const check=compare('3d',a,shifted,policy);
 assert.equal(check.result,'same',JSON.stringify(check.operations[0]?.rows.filter(r=>r.result==='failed')));
 for(const params of [{step:.69},{parallelAngle:127},{step:1.4}]){
  const result=compare('3d',a,changed('3d',input,params),policy);
  if(params.step===1.4){
   assert.ok(row(result,'quality','volume').delta>0);
   continue;
  }
  assert.notEqual(result.result,'failed',JSON.stringify(result.operations[0]?.rows.filter(r=>r.result==='failed')));
  assert.ok(row(result,'quality','volume','better').delta<0);
  assert.ok(row(result,'quality','coverage','better').delta>0);
 }
});

test('2D area excludes NC rounding, a narrower strip overall still grew locally',async()=>{
 const input=await referenceCase('2d');
 const a=changed('2d',input,{}),b=changed('2d',input,{resolution:.1});
 const result=compare('2d',a,b,policy);
 const area=row(result,'quality','area','better');
 close(area.before,5640/64);
 close(area.after,5356/64);
 const film=row(result,'quality','filmThickness','better');
 assert.equal(film.beforeViolation,'known defect');
 close(film.before,.426939485);
 const local=row(result,'quality','local residual');
 assert.equal(local.detail,'wall normal');
 assert.ok(local.delta>.12&&Math.abs(local.location[0]-18.04846)<.001);
});

function patchRun(values){
 const field=new Float64Array(49);
 for(const [i,z] of values)field[i]=z;
 const cells=field.filter(z=>z>0).length;
 const metrics={height:Math.max(...field),area:cells/64,coverage:100*(49-cells)/49,volume:field.reduce((s,x)=>s+x)/64};
 return {operations:[{operation:'face',metrics,locations:{},field,nx:7,x0:0,y0:0,load:new Float64Array(49)}]};
}

test('isolated, deeper and growing remnants fail even if all totals improve',()=>{
 const a=patchRun([[0,.08],[1,.08],[2,.08],[20,.03]]);
 const raw=structuredClone(limits);
 raw.cases.face.height=.1;
 const rules=strictPolicy(raw);
 for(const [k,z] of [[46,.04],[20,.06],[18,.03]]){
  const b=patchRun(k===18?[[20,.03],[19,.03],[18,z]]:[[20,.03],[k,z]]);
  const result=compare('face',a,b,rules);
  for(const key of ['height','area','volume','coverage'])row(result,'quality',key,'better');
  const hit=row(result,'quality','local residual');
  assert.deepEqual(hit.location,[k%7*pitch,Math.floor(k/7)*pitch]);
 }
});

test('only an earlier, scoped, justified quality allowance may cover an intentional loss',()=>{
 const raw=structuredClone(limits);
 raw.cases.face.height=.1;
 const proposed=structuredClone(raw);
 const op=proposed.cases.face.operations[0];
 op.approved={};
 for(const [key,bound] of Object.entries({height:.05,area:1/64,coverage:97,volume:.05/64,'local residual':.05})){
  op.approved[key]={bound,reason:'Approved fixture change PR 42'};
 }
 const a=patchRun([]),b=patchRun([[9,.05]]);
 for(const base of [undefined,raw]){
  const failed=compare('face',a,b,strictPolicy(proposed,base));
  row(failed,'quality','height');
  row(failed,'quality','local residual');
 }
 const approved=strictPolicy(proposed,proposed);
 const item=compare('face',a,b,approved);
 assert.equal(item.result,'worse');
 assert.equal(row(item,'quality','local residual','worse').approval.bound,.05);
 assert.match(markdown({mode:'quick',result:item.result,cases:[item]}),/approved loss .*PR 42/);
 const above=compare('face',a,patchRun([[9,.051]]),approved);
 row(above,'quality','height');
 row(above,'quality','local residual');
 op.approved.height.reason='';
 assert.throws(()=>strictPolicy(proposed,proposed),/reason/);
 op.approved={wall:{bound:1,reason:'Forbidden'}};
 assert.throws(()=>strictPolicy(proposed,proposed),/Forbidden allowance/);
});

test('a missing measurement fails even without a limit',()=>{
 const copy=structuredClone(p01);
 delete copy.operations[0].metrics.radialTypical;
 const hit=row(compare('p01',p01,copy,policy),'cutting','radialTypical');
 assert.match(hit.detail,/missing/);
});

test('constant-Z G17 ball sweep and mesh contact agree with fine chords in both directions',()=>{
 const mesh={triangles:[[0,1.9,0,.1,2.1,0,-.1,2.1,0],[0,-1.9,0,.1,-2.1,0,-.1,-2.1,0]]};
 const contact=ballContact(mesh,.5),tool={tool:'ball'};
 for(const sign of [-1,1]){
  const m={a:[2,0,-.001],b:[-2,0,-.001],center:[0,0],start:0,sign,radius:2,sweep:Math.PI};
  const points=[[0,2.15*sign],[1,1.95*sign],[2,-.1*sign],[0,0]];
  const depths=points.map(()=>Infinity);
  let distance=.5,a=m.a;
  for(let i=1;i<=8192;i++){
   const b=at(m,i/8192),length=Math.hypot(b[0]-a[0],b[1]-a[1]);
   const chord={a,b,length,run:length};
   const z=sweep(chord,tool,.5);
   for(const [j,[x,y]] of points.entries())depths[j]=Math.min(depths[j],z(x,y));
   distance=Math.min(distance,contact(chord).distance);
   a=b;
  }
  const z=sweep(m,tool,.5);
  for(const [j,[x,y]] of points.entries()){
   if(Number.isFinite(depths[j]))close(z(x,y),depths[j]);
   else assert.equal(z(x,y),Infinity);
  }
  close(distance,.499);
  close(contact(m).distance,distance);
  const helix={...m,b:[-2,0,0]};
  assert.throws(()=>contact(helix),/ball helix/);
  assert.throws(()=>sweep(helix,tool,.5),/ball helix/);
 }
});

test('a slower fix needs a prior time approval, bounded and also applied to the program total',()=>{
 const before=p01.operations[0].metrics.seconds;
 const slower=extra=>{
  const next=structuredClone(p01);
  next.operations[0].metrics.seconds=before+extra;
  return next;
 };
 const approved=structuredClone(limits);
 approved.cases.p01.operations[0].approved={seconds:{bound:before+10,reason:'Safer entry'}};
 const self=compare('p01',p01,slower(10),strictPolicy(approved,limits));
 row(self,'efficiency','seconds');
 const merged=strictPolicy(approved,approved);
 const accepted=compare('p01',p01,slower(10),merged);
 assert.equal(row(accepted,'efficiency','seconds','worse').approval.reason,'Safer entry');
 assert.equal(accepted.result,'worse');
 const excess=compare('p01',p01,slower(11),merged);
 row(excess,'efficiency','seconds');
 approved.cases.p01.operations[0].approved={gouge:{bound:1,reason:'No'}};
 assert.throws(()=>strictPolicy(approved,approved),/Forbidden allowance/);
});
