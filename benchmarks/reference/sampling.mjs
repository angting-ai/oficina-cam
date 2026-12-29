// @ts-check
import {calculateReference,postReference,referenceCase,referenceIds} from '../../tests/helpers/cam-reference.mjs';
import {measure} from './measure.mjs';
import {pitch} from './geometry.mjs';
import limits from './limits.json' with {type:'json'};

// Calibration only. Replay one NC per case, without changing the reference or the decision rules.
const offsets=[[0,0],[-3,-3],[3,3],[-3,3],[3,-3]].map(pair=>pair.map(n=>n*pitch/8));
const keys=['height','area','volume','coverage','deviation','filmThickness','filmArea','filmWidth',
 'axialMax','allowanceLoss','unreachable'];
for(const id of referenceIds){
 if(process.argv.length>2&&!process.argv.slice(2).includes(id))continue;
 const input=await referenceCase(id);
 const nc=postReference(calculateReference(structuredClone(input)));
 const ranges=[];
 for(const offset of offsets){
  const ops=measure(id,input,nc,limits.cases[id],undefined,offset);
  for(const [i,{metrics,field,operation}] of ops.entries()){
   const values=Object.fromEntries(keys.filter(k=>metrics[k]!=null).map(k=>[k,metrics[k]]));
   console.log(JSON.stringify({id,operation,offset,values}));
   const stats=ranges[i]??={rows:[],min:field.slice(),max:field.slice()};
   stats.rows.push(values);
   if(metrics.deviation==null&&!input.drawing?.section)continue;
   for(let k=0;k<field.length;k++){
    stats.min[k]=Math.min(stats.min[k],field[k]);
    stats.max[k]=Math.max(stats.max[k],field[k]);
   }
  }
 }
 for(const [i,{rows,min,max}] of ranges.entries()){
  const spread={};
  for(const key of Object.keys(rows[0])){
   const values=rows.map(row=>row[key]);
   spread[key]=Math.max(...values)-Math.min(...values);
  }
  if('deviation' in spread||input.drawing?.section){
   let peak=0;
   for(let k=0;k<min.length;k++)if(max[k]-min[k]>peak)peak=max[k]-min[k];
   spread.column=peak;
  }
  console.log(JSON.stringify({id,i,spread}));
 }
}
