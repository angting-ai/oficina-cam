// @ts-check
import {test} from 'node:test';
import {verify42} from '../../helpers/adaptive42.mjs';

test('40x30 D8 at the limiting corner radius',()=>{
 verify42({r:4.2});
 verify42({r:4.2,strategy:'engagement'});
});
test('40x30 D8 preserves both R5 programs',()=>{
 verify42({r:5},'dd4cdcf58df61bc957548a65aa4f77296d12f3d559ac176169fd67e4e2b508a5');
 verify42({r:5,strategy:'engagement'},'6e92c491d305f1e29355ab7d122a8b6bca3d55f7b6fc01a51ca5713427ab6052');
});
test('40x30 D8 at 2 mm radial engagement',()=>{
 verify42({step:2});
 verify42({step:2,strategy:'engagement'},'10088b4b4eeca186bd92d30001c172c345da441e6e458704a4b1ec9e1b52af8c');
});
