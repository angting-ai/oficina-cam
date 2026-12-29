// @ts-check
function value(v){
 if(v==null)return '—';
 if(typeof v==='number')return String(Number(v.toFixed(7)));
 return String(v).replace(/[|<>\r\n]/g,' ');
}

function table(rows){
 const lines=['| Group | Metric | Before | After | Δ | Limit | Result | XYZ mm / evidence |','|---|---|---:|---:|---:|---|---|---|'];
 for(const row of rows){
  const {group,key,before,after,delta,limit,result,warning,location,detail}=row;
  const notes=[result,warning?'warning':'',row.beforeViolation?'base '+row.beforeViolation:'',row.afterViolation].filter(Boolean);
  if(row.approval)notes.push('approved loss ('+row.approval.bound+'): '+row.approval.reason);
  const margin=row.threshold!=null?'significance '+value(row.threshold):row.noise?'noise '+value(row.noise):'';
  const evidence=[location?.map(value).join(', '),detail,margin].filter(Boolean).join(' · ');
  const cells=[group,key,before,after,delta,limit??(group==='quality'?'no loss':'—'),notes.join(', '),evidence];
  lines.push('| '+cells.map(value).join(' | ')+' |');
 }
 return lines.join('\n');
}

export function markdown(report){
 const known=report.cases.flatMap(c=>c.operations).flatMap(op=>op.rows).filter(r=>r.afterViolation==='known defect');
 const lines=['## CAM '+report.mode+' · '+report.result+' · '+value(report.ms)+' ms',
  'Absolute checks with known defects in the proposal: '+known.length+'. See affected rows below.',
  'Mach3 XYZ · mm, mm², mm³, degrees, coverage %, seconds, calculation ms. Grid 0.125 mm.',
  'No machine qualification. No assembly, rotary, fixture or controller dynamics. See benchmarks/cam-comparison.md.'];
 for(const item of report.cases){
  const signal=item.hashChanged?'changed':'unchanged';
  lines.push('### '+item.id+' · '+item.result+(item.ms?' · '+value(item.ms)+' ms · NC '+signal:''));
  if(item.isNew){
   const defects=item.operations.flatMap(op=>op.rows.filter(row=>row.afterViolation==='known defect').map(row=>row.key));
   lines.push('**NEW · no base limits** · known defects in proposal: '+(defects.join(', ')||'none'));
  }
  if(item.rows.length)lines.push(table(item.rows));
  for(const op of item.operations){
   if(op.layers){
    const n=Math.max(op.layers.length,op.beforeLayers.length);
    const rows=Array.from({length:n},(_,i)=>{
     const a=op.beforeLayers[i],b=op.layers[i];
     return [a?.z,a?.axial,b?.z,b?.axial,b?.location?.map(value).join(', ')];
    });
    lines.push('| Z before | Axial before | Z after | Axial after | XYZ mm |\n|---|---|---|---|---|\n'+
     rows.map(row=>'| '+row.map(value).join(' | ')+' |').join('\n'));
   }
   const hash=op.hashChanged?'changed':'unchanged';
   lines.push('#### '+op.name+' · '+op.result+' · path '+hash,table(op.rows));
  }
 }
 return lines.join('\n\n')+'\n';
}
