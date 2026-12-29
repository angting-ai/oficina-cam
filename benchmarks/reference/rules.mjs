// @ts-check
import {epsilon} from './geometry.mjs';
import {localLoss,normalNoise} from './local-loss.mjs';
import {groups} from './policy.mjs';
export {strictPolicy} from './policy.mjs';

export function failure(id,error){
 return {id,result:'failed',operations:[],rows:[{group:'integrity',key:'calculation',result:'failed',detail:String(error)}]};
}

function status(rows){
 if(rows.some(r=>r.result==='failed'))return 'failed';
 if(rows.some(r=>r.result==='worse'))return 'worse';
 if(rows.some(r=>r.result==='better'))return 'better';
 return rows.some(r=>r.result==='same')?'same':'not measured';
}

function decideLoss(row,op){
 const approval=op.approved[row.key];
 const allowed=approval&&(row.key==='coverage'?row.after>=approval.bound-epsilon:row.after<=approval.bound+epsilon);
 if(allowed){
  row.approval=approval;
  row.result='worse';
 }else row.result='failed';
}

function rowFor(group,key,before,after,limit,policy,op){
 const row={group,key,before,after,limit,delta:null,result:'not measured',warning:false};
 if(before==null&&after==null)return row;
 if(!Number.isFinite(after)){
  row.detail='missing or invalid measurement';
  row.result='failed';
  return row;
 }
 const measured=Number.isFinite(before);
 if(measured)row.delta=after-before;
 else if(before!=null)throw Error('Invalid base metric '+key);
 const loss=key==='coverage'?-row.delta:row.delta;
 const quality=group==='quality';
 const fallback=key==='filmThickness'?normalNoise:['height','deviation'].includes(key)?.0005:0;
 const noise=quality?Math.max(op.noise[key]??0,fallback):0;
 if(quality)row.noise=noise;
 if(measured)row.result=Math.abs(loss)<=noise+epsilon?'same':loss>0?'worse':'better';
 if(group==='cost'||group==='film'){
  row.limit='report only';
  return row;
 }
 if(group==='efficiency'){
  row.percent=before?100*loss/before:null;
  row.limit=key==='seconds'?policy.timePercent+'%':'warn '+policy.warnPercent+'%';
  if(loss>epsilon&&loss>=before*policy.warnPercent/100)row.warning=true;
  if(key==='seconds'&&loss>before*policy.timePercent/100+epsilon)decideLoss(row,op);
  return row;
 }
 if(quality&&loss>noise+epsilon)decideLoss(row,op);
 if(limit!=null){
  const known=quality?op.known[key]:null;
  for(const [side,value] of [['before',before],['after',after]]){
   if(value==null||value<=limit+epsilon)continue;
   const recorded=known!=null&&value<=known+noise+epsilon;
   row[side+'Violation']=recorded?'known defect':'unregistered violation';
   if(!recorded&&key==='volume'&&value<=limit+noise+epsilon)delete row[side+'Violation'];
   else if(!recorded)row.result='failed';
  }
 }
 if(row.result==='failed')delete row.approval;
 return row;
}

function counts(row){
 return row.result==='failed'||!row.informational&&!['film','cost'].includes(row.group);
}

function operation(a,b,limits,op,policy){
 if(!a||!b||a.operation!==b.operation)throw Error('Missing or changed operation');
 const rows=[];
 for(const [group,keys] of Object.entries(groups))for(const key of keys){
  const dimensional=['height','deviation','filmThickness'].includes(key);
  const limit=group==='safety'?0:dimensional?limits.height:op[key]??null;
  const av=key==='ms'?a.ms:a.metrics[key],bv=key==='ms'?b.ms:b.metrics[key];
  if(group==='film'&&av==null&&bv==null)continue;
  const row=rowFor(group,key,av,bv,limit,policy,op);
  row.location=b.locations[key];
  row.beforeLocation=a.locations[key];
  if(group==='cutting'&&limit==null&&(a.x0!==b.x0||a.y0!==b.y0)&&row.result!=='failed'){
   row.limit='report only (shifted grid)';
   row.informational=true;
  }
  rows.push(row);
 }
 const loss=localLoss(a,b,op,limits.height);
 if(loss){
  decideLoss(loss,op);
  rows.push(loss);
 }
 if(op.axialMax!=null){
  const overload=localLoss(a,b,op,op.axialMax,true);
  if(overload)rows.push(overload);
 }
 return {name:b.operation,hashChanged:a.pathHash!==b.pathHash,rows,result:status(rows.filter(counts))};
}

// A program may take the approved time of its operations plus the usual margin of the others.
function programTime(a,ops,policy){
 const reason=ops.map(op=>op.approved.seconds?.reason).filter(Boolean).join('; ');
 if(!reason)return {approved:{}};
 const margin=1+policy.timePercent/100;
 const bound=ops.reduce((sum,op,i)=>sum+(op.approved.seconds?.bound??a.operations[i].metrics.seconds*margin),0);
 return {approved:{seconds:{bound,reason}}};
}

export function compare(id,a,b,policy){
 try{
  const limits=policy.cases[id];
  if([a,b].some(v=>v.operations.length!==limits.operations.length))throw Error('Missing operation '+id);
  const operations=limits.operations.map((op,i)=>operation(a.operations[i],b.operations[i],limits,op,policy));
  const rows=[];
  if(operations.length>1){
   const program=programTime(a,limits.operations,policy);
   for(const key of [...groups.efficiency,'points','ms']){
    const total=run=>{
     const values=run.operations.map(op=>key==='ms'?op.ms:op.metrics[key]);
     return values.some(v=>v==null)?null:values.reduce((sum,v)=>sum+v,0);
    };
    rows.push(rowFor(groups.efficiency.includes(key)?'efficiency':'cost',key,total(a),total(b),null,policy,program));
   }
  }
  const result=status([...operations,...rows.filter(counts)]);
  return {id,result,hashChanged:a.ncHash!==b.ncHash,operations,rows};
 }catch(error){
  return failure(id,error);
 }
}

export function verdict(ids,cases){
 if(!ids.length||cases.length!==ids.length||ids.some((id,i)=>id!==cases[i]?.id))return 'failed';
 return status(cases);
}
