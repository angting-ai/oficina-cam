// @ts-check
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {generate,gcode} from '../../../src/cam/engine.js';
import {adaptive15Cases} from '../../helpers/adaptive15-cases.mjs';
import {pocket42,replay42} from '../../helpers/adaptive42.mjs';

test('STEP floor, D8, full and partial final stepdown',async()=>{
 const {model,p,options}=(await adaptive15Cases()).find(f=>f.id==='rectangle');
 const request={...p,diameter:8,shankDiameter:8,step:1,depth:3,meshTolerance:.05,allowance:.2};
 const result=generate(model,request,undefined,options);
 assert.equal(result.adaptive2d.geometrySource,'step');
 assert.deepEqual(result.adaptive2d.layers,[-3,-4.8]);
 const measured=replay42(result,gcode(result,options),0,[8,62,54,38]);
 console.log('STEP',measured);
});

test('A square island and a second chamber behind a 6 mm neck cannot be bypassed',()=>{
 for(const island of [true,false]){
  const {model,p}=pocket42({strategy:'engagement'});
  const cavity=p.areaCavities[0];
  cavity.seed=[8,15];
  if(island)cavity.loops.push([[15,10],[23,10],[23,18],[15,18]]);
  else cavity.loops[0]=[[0,0],[16,0],[16,12],[24,12],[24,0],[40,0],[40,30],[24,30],[24,18],[16,18],[16,30],[0,30]];
  assert.throws(()=>generate(model,p),/não conseguiu cobrir a região dentro da tolerância/);
 }
});

test('Acute and obtuse corners retain refusal when the default wave cannot reach every sample',()=>{
 const {model,p}=pocket42();
 p.areaCavities[0].loops[0]=[[7,0],[40,0],[33,30],[0,30]];
 assert.throws(()=>generate(model,p),/não limpou a cavidade dentro da tolerância/);
});

test('Insufficient radial load remains blocked before recovery',()=>{
 const {model,p}=pocket42({step:.08});
 assert.throws(()=>generate(model,p),/Carga ótima insuficiente/);
});
