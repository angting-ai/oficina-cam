// @ts-check
import test from 'node:test';
import assert from 'node:assert/strict';
import {referenceCase,calculateReference,postReference} from '../helpers/cam-reference.mjs';
import {close,policy,regenerate,row} from '../helpers/roughing-checks.mjs';
import {compare,verdict} from '../../benchmarks/reference/rules.mjs';
import {measure} from '../../benchmarks/reference/measure.mjs';
import {at,sweep} from '../../benchmarks/reference/geometry.mjs';
import {readMotion} from '../../benchmarks/reference/motion.mjs';

test('slot-a · regenerated paths and NC change under the original contract',async()=>{
 const id='slot-a',input=await referenceCase(id),base=regenerate(id,input);
 for(const [step,state,key] of [[1.599,'same','contactMax'],[1.7,'failed','overload']]){
  const next=regenerate(id,input,{step});
  const report=compare(id,base,next,policy);
  assert.ok(report.hashChanged&&report.operations[0].hashChanged);
  const hit=row(report,'cutting',key,state);
  assert.equal(report.result,state);
  if(key==='overload')assert.ok(hit.after>4);
 }
});

async function sample(id){
 const input=await referenceCase(id);
 const text=postReference(calculateReference(structuredClone(input)));
 const run=nc=>({operations:measure(id,input,nc,policy.cases[id])});
 const base=run(text);
 const check=nc=>compare(id,base,run(nc),policy);
 const insert=blocks=>check(text.replace('G4 P3','G4 P3\n'+blocks+'\nG0 Z'+input.p.safe));
 const delay=ratio=>check(text.replace('M30','G4 P'+ratio*base.operations[0].metrics.seconds+'\nM30'));
 return {input,text,base,check,insert,delay};
}

// Lift just the moves intersecting a neighbourhood. Keep every other native
// arc, modal endpoint and feed. The unchanged upper passes remain in stock history.
function omitNear(text,p,x,y,z,radius){
 const lines=text.split('\n');
 let lifted=false;
 for(const m of readMotion(text,[p])){
  if(!m.run||m.rapid||m.a[2]!==z||m.b[2]!==z||sweep(m,p,radius)(x,y)!==z)continue;
  const blocks=[],n=Math.ceil(m.run/.05);
  for(let t=1;t<=n;t++){
   const [i,j]=t===n?m.b:at(m,t/n);
   const skip=Math.hypot(i-x,j-y)<=radius;
   if(skip!==lifted)blocks.push(skip?'G0 Z'+p.safe:'G1 Z'+z+' F'+p.plunge);
   lifted=skip;
   blocks.push((skip?'G0':'G1')+' X'+i.toFixed(3)+' Y'+j.toFixed(3)+(skip?'':' F'+m.feed));
  }
  lines[m.line-1]=blocks.join('\n');
 }
 return lines.join('\n');
}

for(const [id,wall,island,y,low,above] of [
 ['step-a',8,21,30,-4.5,-2.5],['terrace-a',3,12,13,-4.798,-4]
]){
 test(id+' · wall, island, stock reserve and missing region',async()=>{
  const {insert,text,check,input}=await sample(id);
  for(const x of [wall+1.999,island-1.999]){
   const hit=row(insert('G0 X'+x+' Y'+y+'\nG1 Z-1 F300'),'safety','wall');
   close(hit.after,.001);
   close(hit.location[0],x);
   close(hit.location[1],y);
   close(hit.location[2],-1);
  }
  const x=wall+2.05;
  const reserve=insert('G0 X'+x+' Y'+y+'\nG1 Z-1 F300');
  const hit=row(reserve,'quality','allowanceLoss');
  close(hit.after,input.p.allowance-.05);
  close(hit.location[0],x);
  close(row(reserve,'safety','wall','same').after,0);
  const center=island-3.5;
  const gap=check(omitNear(text,input.p,center,y,low,3.5));
  const local=row(gap,'quality','local residual');
  console.log('local',id,local);
  close(local.after,local.detail==='wall normal'?input.p.diameter/2:above-low);
  const [u,v]=local.location;
  assert.ok(Math.hypot(u-center,v-y)<6&&u<island);
 });
}

for(const [id,z] of [['through-a',-2.8],['blind-a',-2.798]]){
 test(id+' · slot, depth, overload, rapid, entry and elapsed time',async()=>{
  const {insert,text,check,delay}=await sample(id);
  const start='G0 X-3 Y10\nG1 Z-1.5 F300\n';
  const cut=insert(start+'G1 X20 F1200');
  const full=row(cut,'cutting','contactMax');
  close(full.after,180);
  close(full.location[1],10);
  close(full.location[2],-1.5);
  const length=row(cut,'cutting','overload');
  assert.ok(length.after>=20&&length.location[0]<0);
  close(row(cut,'cutting','radialMax').after,4);
  const rapid=row(insert(start+'G0 X20'),'safety','rapidContact');
  close(rapid.after,1.5);
  assert.ok(rapid.location[0]<1&&rapid.location[1]>=8&&rapid.location[1]<=12);
  const depth=row(insert('G0 X-3 Y10\nG1 Z-3 F300\nG1 X20 F1200'),'cutting','axialMax');
  close(depth.after,3);
  close(depth.location[2],-3);
  const angle=row(insert('G0 X2 Y10\nG1 Z0 F300\nG1 X12 Z-1'),'cutting','angle');
  close(angle.after,Math.atan(.1)*180/Math.PI);
  assert.deepEqual(angle.location,[12,10,-1]);
  const first=text.indexOf('G1 Z-1.500'),last=text.indexOf('G1 Z'+z.toFixed(3));
  assert.ok(first>0&&last>first);
  const layer=check(text.slice(0,last)+'G0 Z10\nM30');
  const missing=row(layer,'quality','missingLayers');
  close(missing.after,1);
  close(missing.location[2],z);
  const slot=check(text.slice(0,first)+'G1 Z0 F300\nG0 Z10\nM30');
  const loss=row(slot,'quality','height');
  close(loss.after,-z);
  assert.ok(loss.location[0]>=0&&loss.location[0]<=30);
  close(row(slot,'quality','missingLayers').after,2);
  const warning=delay(.04);
  close(row(warning,'efficiency','seconds','worse').percent,4);
  assert.equal(warning.result,'worse');
  const slow=delay(.06);
  close(row(slow,'efficiency','seconds').percent,6);
  const other=await sample(id==='through-a'?'irregular-a':'ridge-a');
  const second=other.check(other.text.replace('G4 P3','G4 P2'));
  const time=row(second,'efficiency','seconds','better');
  close(time.delta,-1);
  assert.equal(second.result,time.percent<=-1?'better':'same');
  const gain=second.result==='better'?second:other.check(other.text.replace('G4 P3','G4 P1'));
  assert.equal(gain.result,'better');
  assert.equal(verdict([gain.id,slow.id],[gain,slow]),'failed');
 });
}
