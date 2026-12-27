// @ts-check
import {test} from 'node:test';
import {verify42} from '../../helpers/adaptive42.mjs';

for(const strategy of [undefined,'engagement','trochoidal','auto']){
 test('40x30 D8 sharp corners, 0.2 mm, '+(strategy??'flow'),()=>{
  verify42({strategy,tol:.2});
 });
}
