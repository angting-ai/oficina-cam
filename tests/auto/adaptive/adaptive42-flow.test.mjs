// @ts-check
import {test} from 'node:test';
import {verify42} from '../../helpers/adaptive42.mjs';

test('40x60 D4 retains the original winning layout and NC bytes',()=>{
 verify42({h:60,d:4},'7a4a8fb98658851f26b0411ea4ccb95363696eb81acb6f5b5ddfc01b5594424a');
});
test('40x60 D6 clears sharp corners on every plane',()=>{
 verify42({h:60,d:6});
});
