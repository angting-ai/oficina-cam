// @ts-check
import test from 'node:test';
import assert from 'node:assert/strict';
import {referenceCase} from '../../helpers/cam-reference.mjs';
import {api,close,policy,regenerate,row} from '../../helpers/roughing-checks.mjs';
import {compare} from '../../../benchmarks/reference/rules.mjs';
import {calculate} from '../../../benchmarks/reference/calculate.mjs';

// Recalculate with different geometry, evaluating the emitted NC against
// the original drawing, requested depths, engagement and allowance.
const variations={
 'irregular-b':[[{step:1.195},'same','quality','filmThickness']],
 'irregular-a':[
  [{meshTolerance:.09},'better','quality','filmThickness'],
  [{step:1.3},'failed','efficiency','seconds']
 ],
 'through-a':[
  [{meshTolerance:.099},'same','quality','filmThickness'],
  [{depth:1.4},'better','cutting','axialMax'],
  [{step:1.17},'failed','quality','local residual']
 ],
 'ridge-a':[
  [{meshTolerance:.05},'same','quality','height'],
  [{meshTolerance:.02},'better','quality','height'],
  [{direction:'y'},'failed','quality','volume']
 ],
 'blind-b':[
  [{step:1.495,adaptiveLoad:1.495},'same','cutting','contactMax'],
  [{step:1.4,adaptiveLoad:1.4},'better','cutting','contactMax']
 ],
 'blind-a':[[{step:1.17,adaptiveLoad:1.17},'failed','quality','filmThickness']]
};

for(const [id,trials] of Object.entries(variations)){
 test(id+' · regenerated paths and NC change under the original contract',async()=>{
  const input=await referenceCase(id);
  const base=regenerate(id,input);
  for(const [patch,state,group,key] of trials){
   const next=regenerate(id,input,patch);
   const report=compare(id,base,next,policy);
   assert.ok(report.hashChanged&&report.operations[0].hashChanged,JSON.stringify({id,patch}));
   const hit=row(report,group,key,state);
   assert.equal(report.result,state,JSON.stringify(report.operations[0].rows.filter(r=>r.result==='failed')));
   if(key==='seconds')assert.ok(hit.percent>5);
   if(key==='local residual'){
    const peak=row(report,'quality','filmThickness','same');
    assert.ok(peak.delta>0&&peak.delta<.01);
    assert.ok(hit.before<.01&&hit.after>.1);
    assert.deepEqual(hit.location,[1.84375,6.2,-2.8]);
   }
   if(id==='irregular-a'&&state==='better'){
    const time=row(report,'efficiency','seconds','worse');
    assert.ok(!time.warning&&time.percent<1);
   }
  }
 });
}

test('a local rise on a flat floor cannot hide under an existing high crest or the global volume margin',async()=>{
 const id='ridge-a',input=await referenceCase(id);
 const a=regenerate(id,input);
 const b=calculate(id,input,policy.cases[id],{
  ...api,generate:(...args)=>{
   const result=structuredClone(api.generate(...args));
   for(const path of result.paths)for(const point of path){
    const [x,y]=point;
    if(x>=0&&x<=3&&y>=3&&y<=13)point[2]+=.2;
   }
   return result;
  }
 });
 const report=compare(id,a,b,policy);
 const hit=row(report,'quality','local residual');
 assert.ok(hit.location[0]<3&&hit.location[1]>=3&&hit.location[1]<=13);
 assert.ok(hit.after>.09&&hit.before<.01);
 close(hit.limit-hit.before,.01);
 close(row(report,'quality','height','same').delta,0);
 assert.ok(row(report,'quality','volume','same').delta>0);
});

test('redistributed and evenly spaced layers reach the same floor without exceeding the requested drop',async()=>{
 const id='step-a',input=await referenceCase(id),base=regenerate(id,input);
 for(const depth of [2.4,2.25]){
  const next=regenerate(id,input,{depth});
  const report=compare(id,base,next,policy);
  assert.ok(report.hashChanged&&report.operations[0].hashChanged);
  assert.equal(report.result,'better');
  assert.deepEqual(next.operations[0].layers.map(l=>l.z),[-depth,-4.5]);
  close(row(report,'quality','missingLayers','same').after,0);
  close(row(report,'quality','volume','same').delta,0);
  close(row(report,'cutting','plungeMax','better').after,depth);
 }
});
