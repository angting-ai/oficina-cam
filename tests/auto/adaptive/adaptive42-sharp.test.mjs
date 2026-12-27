// @ts-check
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {generate,gcode} from '../../../src/cam/engine.js';
import {pocket42,verify42} from '../../helpers/adaptive42.mjs';

for(const strategy of ['engagement','trochoidal','auto']){
 test('40x30 D8 sharp corners, 0.05 mm, '+strategy,()=>{
  const result=verify42({strategy});
  if(strategy==='engagement'){
   const {model,p}=pocket42({strategy});
   assert.equal(gcode(generate(model,p)),gcode(result));
  }
 });
}
