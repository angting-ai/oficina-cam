// @ts-check
export const groups={
 safety:['gouge','sphere','wall','rapidContact','depth','upper','vertical','shank','holder','fixtures','plungeApproval','linkContact'],
 quality:['height','filmThickness','area','volume','coverage','deviation','allowanceLoss','missingLayers'],
 cutting:['axialMax','axialTypical','radialMax','radialTypical','fullWidth','angle',
  'contactMax','contactTypical','above','overload','plunges','plungeMax'],
 film:['reachableArea','filmShare','axialOverArea','filmHeight','filmArea','filmAxial','filmWidth','filmLoadArea','linkCut',
  'unreachableArea','unreachable','entryFullWidth','engaged'],
 efficiency:['seconds','cut','rapid','retracts'],
 cost:['points','ms']
};

function minimum(a,b){
 if(!Number.isFinite(a)||!Number.isFinite(b)||Math.min(a,b)<0)throw Error('Invalid limit');
 return Math.min(a,b);
}

function approvals(op){
 const result={};
 for(const [key,value] of Object.entries(op?.approved??{})){
  if(![...groups.quality,'local residual','seconds'].includes(key))throw Error('Forbidden allowance for '+key);
  if(typeof value?.reason!=='string'||!value.reason.trim())throw Error('Missing approval reason for '+key);
  minimum(value.bound,value.bound);
  result[key]=value;
 }
 return result;
}

function strictOperation(prior,b){
 const a=prior??b;
 const result={known:{},noise:{},approved:{}};
 for(const key of [...groups.cutting,'volume','missingLayers']){
  if(key in a||key in b)result[key]=minimum(a[key]??b[key],b[key]??a[key]);
 }
 for(const [key,value] of Object.entries(a.known??{})){
  if(key in (b.known??{}))result.known[key]=minimum(value,b.known[key]);
 }
 for(const [key,value] of Object.entries(b.noise??{})){
  result.noise[key]=minimum(value,a.noise?.[key]??0);
 }
 const original=approvals(prior);
 for(const [key,{reason,bound}] of Object.entries(approvals(b))){
  const old=original[key];
  if(!old||old.reason!==reason)continue;
  result.approved[key]={reason,bound:key==='coverage'?Math.max(bound,old.bound):Math.min(bound,old.bound)};
 }
 return result;
}

export function strictPolicy(proposed,base){
 const cases={},previous=base??proposed;
 for(const id of new Set([...Object.keys(previous.cases),...Object.keys(proposed.cases)])){
  const prior=base?.cases[id],b=proposed.cases[id];
  if(!b)throw Error('Missing case '+id);
  const a=prior??b;
  if(a.operations.length!==b.operations.length)throw Error('Changed operation count '+id);
  const operations=b.operations.map((op,i)=>strictOperation(prior?.operations[i],op));
  cases[id]={isNew:!prior,operations,height:minimum(a.height,b.height),quick:a.quick||b.quick};
 }
 const warnPercent=minimum(previous.warnPercent,proposed.warnPercent);
 return {cases,timePercent:minimum(previous.timePercent,proposed.timePercent),warnPercent};
}
