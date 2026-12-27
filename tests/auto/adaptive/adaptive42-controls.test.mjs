// @ts-check
import {test} from 'node:test';
import {verify42} from '../../helpers/adaptive42.mjs';

const hashes={
 engagement:'88d850acba98cdc67681b5cc908cb9edfca0f0924a6d442f5504ef93d5158436',
 trochoidal:'85b5e45325a893e1a228eea7fc5ba291c5a0bd2f00ef0f8b89bb30fac6c1249c',
 auto:'4af929dde7a161bdbaa25dfaa90eb06ed4ceae909e5a51053c3886584462504c'
};
for(const [strategy,digest] of Object.entries(hashes)){
 test('40x60 D8 preserves the existing edge fringe and NC bytes for '+strategy,()=>{
  verify42({h:60,strategy},digest);
 });
}
