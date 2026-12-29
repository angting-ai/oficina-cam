// @ts-check
import assert from 'node:assert/strict';
import {strictPolicy} from '../../benchmarks/reference/rules.mjs';
import {calculate,engine} from '../../benchmarks/reference/calculate.mjs';
import limits from '../../benchmarks/reference/limits.json' with {type:'json'};

const policy=strictPolicy(limits);
const api=await engine('.');
const close=(x,y)=>assert.ok(Math.abs(x-y)<1e-7,x+' vs '+y);

function row(report,group,key,state='failed'){
 const match=report.operations[0]?.rows.find(r=>r.key===key&&r.group===group);
 assert.equal(match?.result,state,JSON.stringify(match??report.rows));
 if(state==='failed')assert.equal(report.result,'failed');
 return match;
}

function regenerate(id,input,patch={}){
 return calculate(id,input,policy.cases[id],{
  ...api,generate:(model,p,...rest)=>api.generate(model,{...p,...patch},...rest)
 });
}

export {api,close,policy,regenerate,row};
